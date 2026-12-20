// ===============================================================
//     Resilient Provider Fetch — retries, backoff, rate limits,
//     outcome classification, concurrency caps, run metrics
// ===============================================================
// WP-02 Phase B (discovery reliability programme, 2026-12-18).
//
// PURPOSE
//   One ingestion boundary for discovery provider calls in the
//   browser. Every provider response lands in exactly ONE of four
//   outcome kinds, and "the provider says there is no data" is
//   never conflated with "we could not get an answer":
//
//     ok              — provider answered with a valid payload
//     confirmed-empty — provider explicitly answered "no data"
//                       (caller-supplied isEmpty predicate)
//     invalid         — an answer arrived but is unusable (non-JSON,
//                       failed schema validation, permanent 4xx)
//     unavailable     — no usable answer could be obtained
//                       (network failure, timeout, 5xx, 429 after
//                       budget, open circuit breaker)
//
// RELIABILITY RULES
//   - Per-attempt timeout via AbortController (default 9s).
//   - Bounded deterministic retries: exponential backoff with NO
//     jitter (base * 2^k, capped) — the same failure sequence always
//     produces the same delay sequence (WP-02 determinism).
//   - HTTP 429/503 honor Retry-After (delta-seconds or HTTP-date),
//     deterministically capped at RETRY_AFTER_CAP_MS so a hostile or
//     broken header cannot stall the pipeline for minutes.
//   - Per-origin in-flight cap (semaphore) — a scan cannot open an
//     unbounded number of parallel sockets to one free-tier provider.
//   - Free-tier awareness: all discovery providers are free-tier; the
//     default attempt budget is small (2 attempts) and every retry is
//     counted so quota burn is observable (run metrics).
//   - Circuit-breaker integration with W.requestGuard is OPT-IN
//     (opts.useGuard, default false): the discovery scan paths issue
//     many legitimate parallel calls per origin and must keep their
//     legacy request pattern; callers that want client-side circuit
//     protection pass useGuard: true. An open circuit then fails fast
//     with kind "unavailable" and ZERO network attempts.
//   - Optional response schema validation via W.schemas (a body that
//     fails its schema is "invalid", not "ok").
//   - Run metrics: every attempt, retry, delay, rate-limit hit and
//     outcome is recorded on the injected run recorder
//     (W.runMetrics contract) when one is passed.
//
// NON-GOALS
//   - No caching policy (caller-owned), no scoring, no confidence.
//   - No Worker changes: this is the client-side ingestion boundary.
// ===============================================================

(function () {
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.providerFetch = W.providerFetch || {};

  const VERSION = "weaver-provider-fetch-v1";

  const KINDS = Object.freeze({
    OK: "ok",
    CONFIRMED_EMPTY: "confirmed-empty",
    INVALID: "invalid",
    UNAVAILABLE: "unavailable",
  });

  const DEFAULTS = Object.freeze({
    timeoutMs: 9000,
    attempts: 2,
    backoffBaseMs: 250,
    backoffMaxMs: 4000,
    maxInFlightPerOrigin: 4,
    retryAfterCapMs: 30000,
  });

  // ── Deterministic delay helpers (no jitter, no Math.random) ──
  function retryDelayMs(attemptIndex, backoffBaseMs, backoffMaxMs) {
    // attemptIndex is 1-based for the wait BEFORE retry #attemptIndex.
    const raw = backoffBaseMs * Math.pow(2, attemptIndex - 1);
    return Math.min(backoffMaxMs, Math.max(0, Math.round(raw)));
  }

  function parseRetryAfterMs(headerValue, now, capMs) {
    if (typeof headerValue !== "string" || !headerValue.trim()) return null;
    const v = headerValue.trim();
    // Delta-seconds form.
    if (/^\d+$/.test(v)) {
      const ms = Number(v) * 1000;
      return Math.min(capMs, ms);
    }
    // HTTP-date form.
    const t = Date.parse(v);
    if (!Number.isNaN(t)) {
      const delta = Math.max(0, t - now);
      return Math.min(capMs, delta);
    }
    return null;
  }

  // ── Per-origin in-flight semaphore ─────────────────────────
  const inFlight = new Map(); // origin -> count
  const waiters = new Map(); // origin -> [resolve]
  const highWater = new Map(); // origin -> max observed in-flight

  function originKeyOf(url) {
    try {
      return new URL(String(url), "https://weaver.invalid/").origin;
    } catch (e) {
      return "invalid-origin";
    }
  }

  function acquireSlot(origin, cap) {
    const current = inFlight.get(origin) || 0;
    if (current < cap) {
      inFlight.set(origin, current + 1);
      const hw = highWater.get(origin) || 0;
      if (current + 1 > hw) highWater.set(origin, current + 1);
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const q = waiters.get(origin) || [];
      q.push(resolve);
      waiters.set(origin, q);
    });
  }

  function releaseSlot(origin) {
    const q = waiters.get(origin);
    if (q && q.length) {
      const next = q.shift();
      if (!q.length) waiters.delete(origin);
      next(); // hand the slot straight to the next waiter (count unchanged)
      return;
    }
    const current = (inFlight.get(origin) || 0) - 1;
    if (current <= 0) inFlight.delete(origin);
    else inFlight.set(origin, current);
  }

  function inFlightSnapshot(origin) {
    const o = origin || undefined;
    if (o) return { origin: o, inFlight: inFlight.get(o) || 0, highWater: highWater.get(o) || 0 };
    const all = {};
    for (const k of inFlight.keys()) all[k] = inFlight.get(k);
    return Object.freeze(all);
  }

  function _record(run, key, delta, gaugeVal) {
    if (!run || typeof run !== "object") return;
    try {
      if (gaugeVal !== undefined) run.gauge(key, gaugeVal);
      else run.count(key, delta);
    } catch (e) {
      // A closed run must never break a fetch — metrics are bookkeeping,
      // not control flow.
    }
  }

  // THE single ingestion entry point.
  // opts: {
  //   timeoutMs, attempts, backoffBaseMs, backoffMaxMs,
  //   maxInFlightPerOrigin, retryAfterCapMs,
  //   schema        — W.schemas name for response validation,
  //   isEmpty(body) — explicit "provider says no data" predicate,
  //   guardKey      — requestGuard key (defaults to the origin),
  //   run           — run-metrics recorder,
  //   fetchFn, delayFn — test injection points (defaults: global
  //                    fetch / setTimeout-based delay)
  // }
  async function fetchJson(url, opts = {}) {
    if (typeof url !== "string" || !url.trim()) {
      return _outcome({ ok: false, kind: KINDS.INVALID, url: String(url), attempts: 0, errors: ["url:required"] });
    }
    const cfg = {
      timeoutMs: Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULTS.timeoutMs,
      attempts:
        Number.isInteger(opts.attempts) && opts.attempts >= 1
          ? opts.attempts
          : DEFAULTS.attempts,
      backoffBaseMs: Number.isFinite(opts.backoffBaseMs)
        ? opts.backoffBaseMs
        : DEFAULTS.backoffBaseMs,
      backoffMaxMs: Number.isFinite(opts.backoffMaxMs)
        ? opts.backoffMaxMs
        : DEFAULTS.backoffMaxMs,
      maxInFlightPerOrigin:
        Number.isInteger(opts.maxInFlightPerOrigin) && opts.maxInFlightPerOrigin >= 1
          ? opts.maxInFlightPerOrigin
          : DEFAULTS.maxInFlightPerOrigin,
      retryAfterCapMs: Number.isFinite(opts.retryAfterCapMs)
        ? opts.retryAfterCapMs
        : DEFAULTS.retryAfterCapMs,
      schema: typeof opts.schema === "string" ? opts.schema : null,
      isEmpty: typeof opts.isEmpty === "function" ? opts.isEmpty : null,
      guardKey: typeof opts.guardKey === "string" && opts.guardKey ? opts.guardKey : null,
      useGuard: opts.useGuard === true,
      run: opts.run && typeof opts.run === "object" ? opts.run : null,
      fetchFn: typeof opts.fetchFn === "function" ? opts.fetchFn : _defaultFetch,
      delayFn: typeof opts.delayFn === "function" ? opts.delayFn : _defaultDelay,
    };

    const origin = originKeyOf(url);
    const guard =
      cfg.useGuard &&
      W.requestGuard &&
      typeof W.requestGuard.before === "function"
        ? W.requestGuard
        : null;
    const guardKey = cfg.guardKey || origin;
    const startedAt = Date.now();
    const errors = [];
    const delaysMs = [];
    let attempts = 0;
    let lastStatus = null;
    let retryAfterMs = null;

    await acquireSlot(origin, cfg.maxInFlightPerOrigin);
    try {
      for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
        // Circuit breaker (when present) gates EVERY attempt: an open
        // circuit fails fast with zero network activity.
        if (guard) {
          try {
            guard.before(guardKey, {});
          } catch (e) {
            errors.push("circuit:" + (e && e.message ? e.message : "open"));
            _record(cfg.run, "provider-fetch:circuit-blocked", 1);
            _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
            return _outcome({
              ok: false,
              kind: KINDS.UNAVAILABLE,
              url,
              attempts,
              lastStatus,
              errors,
              delaysMs,
              durationMs: Date.now() - startedAt,
            });
          }
        }

        attempts += 1;
        _record(cfg.run, "provider-fetch:attempts", 1);
        const attemptStarted = Date.now();
        let resp = null;
        try {
          resp = await cfg.fetchFn(url, { signal: _timeoutSignal(cfg.timeoutMs) });
        } catch (e) {
          // Transport failure: timeout abort or network error — retryable.
          const isAbort =
            e && (e.name === "AbortError" || e.name === "TimeoutError");
          errors.push((isAbort ? "timeout" : "network") + ":" + (e && e.message ? e.message : "failed"));
          _record(cfg.run, "provider-fetch:transport-failures", 1);
          // WP-02A Phase D: timeouts are measured separately from other
          // transport failures (the run receipt must distinguish "the
          // provider was too slow" from "the network broke").
          if (isAbort) _record(cfg.run, "provider-fetch:timeouts", 1);
          _record(cfg.run, "provider-fetch:attempt-duration-ms", undefined, Date.now() - attemptStarted);
          if (guard) _failGuard(guard, guardKey);
          if (attempt < cfg.attempts) {
            const d = retryDelayMs(attempt, cfg.backoffBaseMs, cfg.backoffMaxMs);
            delaysMs.push(d);
            _record(cfg.run, "provider-fetch:backoff-delays", 1);
            _record(cfg.run, "provider-fetch:last-backoff-ms", undefined, d);
            await cfg.delayFn(d);
            continue;
          }
          _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
          return _outcome({
            ok: false,
            kind: KINDS.UNAVAILABLE,
            url,
            attempts,
            lastStatus,
            errors,
            delaysMs,
            durationMs: Date.now() - startedAt,
          });
        }

        lastStatus = typeof resp.status === "number" ? resp.status : null;
        _record(cfg.run, "provider-fetch:http-status:" + String(lastStatus), 1);

        // ── Rate limiting / transient server pressure ──
        if (lastStatus === 429 || lastStatus === 503) {
          errors.push("HTTP " + lastStatus);
          _record(cfg.run, "provider-fetch:rate-limited", 1);
          if (guard) _failGuard(guard, guardKey);
          if (attempt < cfg.attempts) {
            const header = resp.headers && typeof resp.headers.get === "function"
              ? resp.headers.get("retry-after")
              : null;
            const ra = parseRetryAfterMs(header, Date.now(), cfg.retryAfterCapMs);
            const d = ra !== null ? ra : retryDelayMs(attempt, cfg.backoffBaseMs, cfg.backoffMaxMs);
            retryAfterMs = ra;
            delaysMs.push(d);
            _record(cfg.run, "provider-fetch:backoff-delays", 1);
            _record(cfg.run, "provider-fetch:last-backoff-ms", undefined, d);
            if (ra !== null) _record(cfg.run, "provider-fetch:retry-after-honored", 1);
            await cfg.delayFn(d);
            continue;
          }
          _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
          return _outcome({
            ok: false,
            kind: KINDS.UNAVAILABLE,
            url,
            attempts,
            lastStatus,
            errors,
            delaysMs,
            retryAfterMs,
            durationMs: Date.now() - startedAt,
          });
        }

        // ── Permanent client errors: no retry ──
        if (lastStatus >= 400 && lastStatus < 500) {
          errors.push("HTTP " + lastStatus);
          _record(cfg.run, "provider-fetch:outcome:invalid", 1);
          return _outcome({
            ok: false,
            kind: KINDS.INVALID,
            url,
            attempts,
            lastStatus,
            retryAfterMs,
            errors,
            delaysMs,
            durationMs: Date.now() - startedAt,
          });
        }

        // ── Server errors: retryable ──
        if (lastStatus >= 500) {
          errors.push("HTTP " + lastStatus);
          _record(cfg.run, "provider-fetch:server-errors", 1);
          if (guard) _failGuard(guard, guardKey);
          if (attempt < cfg.attempts) {
            const d = retryDelayMs(attempt, cfg.backoffBaseMs, cfg.backoffMaxMs);
            delaysMs.push(d);
            _record(cfg.run, "provider-fetch:backoff-delays", 1);
            _record(cfg.run, "provider-fetch:last-backoff-ms", undefined, d);
            await cfg.delayFn(d);
            continue;
          }
          _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
          return _outcome({
            ok: false,
            kind: KINDS.UNAVAILABLE,
            url,
            attempts,
            lastStatus,
            errors,
            delaysMs,
            durationMs: Date.now() - startedAt,
          });
        }

        // ── 2xx: parse + validate + classify ──
        let body = null;
        try {
          body = await resp.json();
        } catch (e) {
          errors.push("json:" + (e && e.message ? e.message : "unparseable"));
          _record(cfg.run, "provider-fetch:outcome:invalid", 1);
          return _outcome({
            ok: false,
            kind: KINDS.INVALID,
            url,
            attempts,
            lastStatus,
            retryAfterMs,
            errors,
            delaysMs,
            durationMs: Date.now() - startedAt,
          });
        }

        if (cfg.schema) {
          const S = W.schemas;
          if (S && typeof S.validate === "function") {
            try {
              S.validate(cfg.schema, body);
            } catch (e) {
              errors.push("schema:" + (e && e.message ? e.message : "failed"));
              _record(cfg.run, "provider-fetch:schema-rejections", 1);
              _record(cfg.run, "provider-fetch:outcome:invalid", 1);
              return _outcome({
                ok: false,
                kind: KINDS.INVALID,
                url,
                attempts,
                lastStatus,
                retryAfterMs,
                errors,
                delaysMs,
                durationMs: Date.now() - startedAt,
              });
            }
          }
        }

        if (guard) guard.success(guardKey);
        _record(cfg.run, "provider-fetch:attempt-duration-ms", undefined, Date.now() - attemptStarted);

        if (cfg.isEmpty && cfg.isEmpty(body)) {
          // The provider EXPLICITLY answered "no data" — a confirmed
          // empty result, never laundered into an error or a zero.
          _record(cfg.run, "provider-fetch:outcome:confirmed-empty", 1);
          return _outcome({
            ok: true,
            kind: KINDS.CONFIRMED_EMPTY,
            url,
            attempts,
            lastStatus,
            value: body,
            retryAfterMs,
            errors,
            delaysMs,
            durationMs: Date.now() - startedAt,
          });
        }

        _record(cfg.run, "provider-fetch:outcome:ok", 1);
        return _outcome({
          ok: true,
          kind: KINDS.OK,
          url,
          attempts,
          lastStatus,
          value: body,
          retryAfterMs,
          errors,
          delaysMs,
          durationMs: Date.now() - startedAt,
        });
      }

      // Attempt budget exhausted without a classification (cannot
      // happen with the loop above, kept as a fail-closed backstop).
      _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
      return _outcome({
        ok: false,
        kind: KINDS.UNAVAILABLE,
        url,
        attempts,
        lastStatus,
        errors,
        delaysMs,
        durationMs: Date.now() - startedAt,
      });
    } finally {
      releaseSlot(origin);
    }
  }

  function _timeoutSignal(ms) {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      return AbortSignal.timeout(ms);
    }
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  }

  async function _defaultFetch(url, init) {
    if (typeof fetch !== "function") {
      throw new Error("fetch-unavailable");
    }
    return fetch(url, init);
  }

  function _defaultDelay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function _failGuard(guard, key) {
    try {
      guard.failure(key, {});
    } catch (e) {
      /* bookkeeping must never throw */
    }
  }

  function _outcome(fields) {
    return Object.freeze(
      Object.assign(
        {
          contract: VERSION,
          ok: false,
          kind: KINDS.UNAVAILABLE,
          url: null,
          attempts: 0,
          lastStatus: null,
          value: null,
          retryAfterMs: null,
          errors: [],
          delaysMs: [],
          durationMs: null,
        },
        fields,
        { errors: Object.freeze(fields.errors || []), delaysMs: Object.freeze(fields.delaysMs || []) },
      ),
    );
  }

  // Module-level measured totals (run-metrics discipline: only what
  // happened is recorded; nothing is fabricated). Reset only in tests.
  const totals = new Map();
  function _bump(key, delta) {
    totals.set(key, (totals.get(key) || 0) + (delta === undefined ? 1 : delta));
  }
  const _origFetchJson = fetchJson;
  // Wrap to keep module totals without duplicating the loop logic.
  async function fetchJsonWithTotals(url, opts) {
    const res = await _origFetchJson(url, opts);
    _bump("outcomes:" + res.kind);
    if (res.kind === KINDS.OK || res.kind === KINDS.CONFIRMED_EMPTY) _bump("answers");
    else _bump("failures");
    return res;
  }

  W.providerFetch = Object.freeze({
    VERSION,
    KINDS,
    DEFAULTS,
    fetchJson: fetchJsonWithTotals,
    retryDelayMs,
    parseRetryAfterMs,
    inFlightSnapshot,
    _resetTotalsForTests: () => totals.clear(),
    _totalsSnapshot: () => {
      const out = {};
      for (const k of Array.from(totals.keys()).sort()) out[k] = totals.get(k);
      return Object.freeze(out);
    },
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.providerFetch;
  }
})();

if (typeof console !== "undefined") {
  console.log("[ProviderFetch] Resilient ingestion loaded — 4 outcome kinds, deterministic backoff, Retry-After honored, per-origin concurrency cap.");
}

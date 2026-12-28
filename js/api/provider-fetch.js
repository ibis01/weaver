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
//   - Per-origin in-flight and pending admission caps; queued work has
//     a finite deadline and may be cancelled before any upstream call.
//   - An optional caller AbortSignal and an overall deadline stop stale
//     work, including retry waits, as unavailable (never confirmed-empty).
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
    maxPendingPerOrigin: 128,
    maxPendingTotal: 512,
    queueTimeoutMs: 30000,
    deadlineMs: 60000,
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

  // ── Bounded per-origin FIFO admission ─────────────────────────
  // Keep a lease until its actual I/O settles, even if an injected transport
  // ignores abort. Never free capacity just because the caller stopped waiting.
  const inFlight = new Map(); // origin -> Set<lease>
  const waiters = new Map(); // origin -> pending entries
  const highWater = new Map(); // bounded diagnostic history, not admission
  let pendingTotal = 0;
  const MAX_DIAGNOSTIC_ORIGINS = 256;
  const monotonicNow = () =>
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

  function originKeyOf(url) {
    try {
      return new URL(String(url), "https://weaver.invalid/").origin;
    } catch (e) {
      return "invalid-origin";
    }
  }

  function activeCount(origin) {
    return inFlight.get(origin)?.size || 0;
  }
  function canStart(origin, cap) {
    const active = inFlight.get(origin);
    // Honor every currently active caller's lower cap, not just that of
    // the newest caller. A later caller cannot jump a waiting FIFO entry.
    return !active || active.size < Math.min(cap, ...Array.from(active, (x) => x.cap));
  }
  function grant(origin, cap) {
    const lease = { origin, cap, released: false };
    const active = inFlight.get(origin) || new Set();
    active.add(lease);
    inFlight.set(origin, active);
    if (!highWater.has(origin) && highWater.size >= MAX_DIAGNOSTIC_ORIGINS) {
      highWater.delete(highWater.keys().next().value);
    }
    highWater.set(origin, Math.max(highWater.get(origin) || 0, active.size));
    return lease;
  }

  function settleWaiter(entry, result) {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    entry.lifecycle.signal.removeEventListener("abort", entry.onAbort);
    const q = waiters.get(entry.origin);
    const i = q ? q.indexOf(entry) : -1;
    if (i >= 0) {
      q.splice(i, 1);
      pendingTotal--;
      if (!q.length) waiters.delete(entry.origin);
    }
    entry.resolve(result);
  }

  function pump(origin) {
    for (;;) {
      const q = waiters.get(origin);
      if (!q?.length) return;
      const entry = q[0];
      const reason = entry.lifecycle.reason();
      if (reason || monotonicNow() >= entry.expiresAt) {
        settleWaiter(entry, { reason: reason || "queue-timeout", waitedMs: Math.max(0, monotonicNow() - entry.queuedAt) });
        continue;
      }
      if (!canStart(origin, entry.cap)) return;
      settleWaiter(entry, { lease: grant(origin, entry.cap), waitedMs: Math.max(0, monotonicNow() - entry.queuedAt) });
    }
  }

  function acquireSlot(origin, cfg, lifecycle) {
    const reason = lifecycle.reason();
    if (reason) return Promise.resolve({ reason, waitedMs: 0 });
    const q = waiters.get(origin);
    if (!q?.length && canStart(origin, cfg.maxInFlightPerOrigin)) {
      return Promise.resolve({ lease: grant(origin, cfg.maxInFlightPerOrigin), waitedMs: 0 });
    }
    if ((q?.length || 0) >= cfg.maxPendingPerOrigin || pendingTotal >= DEFAULTS.maxPendingTotal) {
      return Promise.resolve({ reason: "queue-overflow", waitedMs: 0 });
    }
    return new Promise((resolve) => {
      const queuedAt = monotonicNow();
      const entry = {
        origin, cap: cfg.maxInFlightPerOrigin, lifecycle, resolve, queuedAt,
        expiresAt: queuedAt + cfg.queueTimeoutMs, settled: false, timer: null, onAbort: null,
      };
      entry.onAbort = () => {
        settleWaiter(entry, { reason: lifecycle.reason() || "cancelled", waitedMs: Math.max(0, monotonicNow() - queuedAt) });
        pump(origin);
      };
      const pending = waiters.get(origin) || [];
      pending.push(entry);
      waiters.set(origin, pending);
      pendingTotal++;
      entry.timer = setTimeout(() => {
        settleWaiter(entry, { reason: lifecycle.reason() || "queue-timeout", waitedMs: Math.max(0, monotonicNow() - queuedAt) });
        pump(origin);
      }, cfg.queueTimeoutMs);
      lifecycle.signal.addEventListener("abort", entry.onAbort, { once: true });
      // Cover an abort between initial admission and listener installation.
      if (lifecycle.reason()) entry.onAbort();
    });
  }

  function releaseSlot(lease) {
    if (!lease || lease.released) return;
    lease.released = true;
    const active = inFlight.get(lease.origin);
    if (active) {
      active.delete(lease);
      if (!active.size) inFlight.delete(lease.origin);
    }
    pump(lease.origin);
  }

  function inFlightSnapshot(origin) {
    if (origin) return { origin, inFlight: activeCount(origin), highWater: highWater.get(origin) || 0 };
    const all = {};
    for (const [k, active] of inFlight) all[k] = active.size;
    return Object.freeze(all);
  }

  function queueSnapshot(origin) {
    return Object.freeze({
      origin: origin || null,
      pending: origin ? waiters.get(origin)?.length || 0 : pendingTotal,
      totalPending: pendingTotal,
      perOriginLimit: DEFAULTS.maxPendingPerOrigin,
      totalLimit: DEFAULTS.maxPendingTotal,
    });
  }

  function lifecycleOf(caller, deadlineMs) {
    const controller = new AbortController();
    const expiresAt = monotonicNow() + deadlineMs;
    let reason = null;
    const abort = (why) => {
      if (!reason) {
        reason = why;
        controller.abort();
      }
    };
    const onCaller = () => abort("cancelled");
    const timer = setTimeout(() => abort("deadline-exceeded"), deadlineMs);
    if (caller) {
      caller.addEventListener("abort", onCaller, { once: true });
      if (caller.aborted) onCaller();
    }
    return {
      signal: controller.signal,
      reason() {
        if (!reason && monotonicNow() >= expiresAt) abort("deadline-exceeded");
        return reason;
      },
      dispose() {
        clearTimeout(timer);
        if (caller) caller.removeEventListener("abort", onCaller);
      },
    };
  }

  function attemptLifetime(parent, ms) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, ms);
    parent.addEventListener("abort", abort, { once: true });
    if (parent.aborted) abort();
    return {
      signal: controller.signal,
      dispose() {
        clearTimeout(timer);
        parent.removeEventListener("abort", abort);
      },
    };
  }

  // Bound the public promise by the request lifecycle, while retaining the
  // outstanding promise so the semaphore can wait for physical I/O to settle.
  // A rejected late promise is consumed, never an unhandled rejection.
  function waitWithinLifecycle(pending, lifecycle) {
    const task = Promise.resolve(pending);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        lifecycle.signal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = () => finish({ aborted: true, task });
      lifecycle.signal.addEventListener("abort", onAbort, { once: true });
      task.then((value) => finish({ value }), (error) => finish({ error, failed: true }));
      if (lifecycle.reason()) onAbort();
    });
  }

  // If an attempt timed out, a cooperative transport normally rejects
  // before the next event-loop turn. Only retry once the previous I/O has
  // actually settled; otherwise keep its lease and refuse promptly.
  function settledAfterAbort(task) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (settled) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(settled);
      };
      const timer = setTimeout(() => finish(false), 0);
      task.then(() => finish(true), () => finish(true));
    });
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
  //   maxInFlightPerOrigin, maxPendingPerOrigin, queueTimeoutMs, deadlineMs,
  //   signal (optional caller AbortSignal), retryAfterCapMs,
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
    function boundedInt(value, fallback, min, max) {
      return Number.isInteger(value) && value >= min
        ? Math.min(max, value)
        : fallback;
    }
    const caller = opts.signal ?? null;
    if (caller !== null && (typeof caller.aborted !== "boolean" ||
      typeof caller.addEventListener !== "function" || typeof caller.removeEventListener !== "function")) {
      return _outcome({ kind: KINDS.UNAVAILABLE, url, attempts: 0, errors: ["invalid-cancellation-signal"] });
    }
    const cfg = {
      timeoutMs: boundedInt(opts.timeoutMs, DEFAULTS.timeoutMs, 1, 60000),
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
      maxInFlightPerOrigin: boundedInt(opts.maxInFlightPerOrigin, DEFAULTS.maxInFlightPerOrigin, 1, DEFAULTS.maxInFlightPerOrigin),
      maxPendingPerOrigin: boundedInt(opts.maxPendingPerOrigin, DEFAULTS.maxPendingPerOrigin, 0, DEFAULTS.maxPendingPerOrigin),
      queueTimeoutMs: boundedInt(opts.queueTimeoutMs, DEFAULTS.queueTimeoutMs, 1, 60000),
      deadlineMs: boundedInt(opts.deadlineMs, DEFAULTS.deadlineMs, 1, 120000),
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

    const lifecycle = lifecycleOf(caller, cfg.deadlineMs);
    let lease = null;
    let pendingIo = null;
    function localUnavailable(reason) {
      errors.push(reason);
      _record(cfg.run, "provider-fetch:" + reason, 1);
      _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
      return _outcome({ ok: false, kind: KINDS.UNAVAILABLE, url, attempts, lastStatus,
        errors, delaysMs, retryAfterMs, durationMs: Date.now() - startedAt });
    }
    async function waitDelay(ms) {
      if (lifecycle.reason()) return lifecycle.reason();
      let delayed;
      try {
        delayed = cfg.delayFn(ms, lifecycle.signal);
      } catch (e) {
        return "retry-delay-failed";
      }
      const outcome = await waitWithinLifecycle(delayed, lifecycle);
      if (outcome.aborted || lifecycle.reason()) return lifecycle.reason() || "cancelled";
      return outcome.failed ? "retry-delay-failed" : null;
    }
    try {
      const admission = await acquireSlot(origin, cfg, lifecycle);
      lease = admission.lease || null;
      _record(cfg.run, "provider-fetch:queue-wait-ms", undefined, admission.waitedMs);
      if (admission.reason || lifecycle.reason()) return localUnavailable(admission.reason || lifecycle.reason());
      for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
        if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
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

        const attemptScope = attemptLifetime(lifecycle.signal, cfg.timeoutMs);
        try {
        attempts += 1;
        _record(cfg.run, "provider-fetch:attempts", 1);
        const attemptStarted = Date.now();
        let resp = null;
        try {
          const transport = cfg.fetchFn(url, { signal: attemptScope.signal });
          const waited = await waitWithinLifecycle(transport, {
            signal: attemptScope.signal,
            reason: () => attemptScope.signal.aborted,
          });
          if (waited.aborted) {
            if (lifecycle.reason()) {
              pendingIo = waited.task;
              return localUnavailable(lifecycle.reason());
            }
            if (!(await settledAfterAbort(waited.task))) {
              pendingIo = waited.task;
              _record(cfg.run, "provider-fetch:timeouts", 1);
              _record(cfg.run, "provider-fetch:transport-failures", 1);
              return localUnavailable("timeout:unsettled-attempt");
            }
            const error = new Error("attempt-timeout");
            error.name = "AbortError";
            throw error;
          }
          if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
          if (waited.failed) throw waited.error;
          if (attemptScope.signal.aborted) {
            const error = new Error("attempt-timeout");
            error.name = "AbortError";
            throw error;
          }
          resp = waited.value;
        } catch (e) {
          if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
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
            attemptScope.dispose();
            const refusal = await waitDelay(d);
            if (refusal) return localUnavailable(refusal);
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
            attemptScope.dispose();
            const refusal = await waitDelay(d);
            if (refusal) return localUnavailable(refusal);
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
            attemptScope.dispose();
            const refusal = await waitDelay(d);
            if (refusal) return localUnavailable(refusal);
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
          const parsing = await waitWithinLifecycle(resp.json(), {
            signal: attemptScope.signal,
            reason: () => attemptScope.signal.aborted,
          });
          if (parsing.aborted) {
            pendingIo = parsing.task;
            if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
            _record(cfg.run, "provider-fetch:timeouts", 1);
            return localUnavailable("timeout:body");
          }
          if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
          if (parsing.failed) throw parsing.error;
          if (attemptScope.signal.aborted) throw new Error("body-timeout");
          body = parsing.value;
        } catch (e) {
          if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
          if (attemptScope.signal.aborted) {
            errors.push("timeout:body");
            _record(cfg.run, "provider-fetch:timeouts", 1);
            _record(cfg.run, "provider-fetch:outcome:unavailable", 1);
            return _outcome({ ok: false, kind: KINDS.UNAVAILABLE, url, attempts, lastStatus,
              retryAfterMs, errors, delaysMs, durationMs: Date.now() - startedAt });
          }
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

        if (lifecycle.reason()) return localUnavailable(lifecycle.reason());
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
        } finally {
          attemptScope.dispose();
        }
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
      lifecycle.dispose();
      if (pendingIo) {
        pendingIo.then(() => releaseSlot(lease), () => releaseSlot(lease));
      } else {
        releaseSlot(lease);
      }
    }
  }

  async function _defaultFetch(url, init) {
    if (typeof fetch !== "function") {
      throw new Error("fetch-unavailable");
    }
    return fetch(url, init);
  }

  function _defaultDelay(ms, signal) {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      if (signal) {
        signal.addEventListener("abort", finish, { once: true });
        if (signal.aborted) finish();
      }
    });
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
    queueSnapshot,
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

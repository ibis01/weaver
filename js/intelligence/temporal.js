// ===============================================================
//          Temporal Integrity — observation time quadruple
// ===============================================================
// WP-01C (engineering programme, 2026-12-15).
//
// PURPOSE
//   Every admitted observation must distinguish four instants:
//     observedAt   — original provider observation time, when the
//                    provider reports one. Unknown stays null.
//     receivedAt   — time Weaver received the observation.
//     evaluatedAt  — analytical evaluation time (injected, never
//                    implicit).
//     expiresAt    — freshness-policy expiration, if a policy gives
//                    this metric one.
//
// BASELINE DEFECTS THIS REPLACES (reproduced on fdb85c82):
//   - js/features/gems.js worker-snapshot ingestion stamps receipt
//     time as observation time downstream (meme-opportunity.js:425-431
//     `prov()` sets observedAt = now at scoring time).
//   - js/intelligence/types.js computeFreshness returns 1.0 for
//     future-dated timestamps (types.js:887-893) — an impossible
//     observation scored fresher than a fresh one.
//   - Cache reads / snapshot reconstruction can silently refresh
//     timestamps because freshness is computed against Date.now()
//     at read time.
//
// INVARIANTS (programme §4):
//   6. Receiving cached data does not make it fresh — no function
//      here mutates observedAt; stampReceipt() changes receivedAt
//      only and freshness is always a pure function of (observedAt,
//      window, evaluatedAt).
//   9. Historical evaluation must never consume future information —
//      every freshness/expiry judgment takes an explicit evaluatedAt.
// ===============================================================

(function () {
  // Environment-safe root: browser (window), Worker/Node (globalThis)
  // or bare CommonJS sandbox — no top-level bindings that would
  // collide inside the concatenated bundle.
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.temporalIntegrity = W.temporalIntegrity || {};

  const VERSION = "weaver-temporal-integrity-v1";

  // Documented clock-skew tolerance: observations dated up to this
  // far in the future (relative to the evaluation clock) are treated
  // as current-time drift, not rejected. Beyond it, they are invalid.
  const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

  function _finiteMs(value) {
    return (
      typeof value === "number" && Number.isInteger(value) && value > 0
    );
  }

  // Validate one instant against an explicit evaluation clock.
  // Returns { ok, time, futureWithinTolerance } or
  // { ok:false, reason: "invalid" | "future" }.
  function validateObservationTime(value, options) {
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    if (!_finiteMs(value)) {
      return { ok: false, reason: "invalid", time: null };
    }
    if (value > now + CLOCK_SKEW_TOLERANCE_MS) {
      return { ok: false, reason: "future", time: value };
    }
    return {
      ok: true,
      time: value,
      futureWithinTolerance: value > now,
    };
  }

  // Build the canonical temporal envelope. Missing observedAt stays
  // null — receipt time is never substituted for an unknown
  // observation time. Never throws: returns
  // { ok:true, envelope } or { ok:false, errors:[...] }.
  function createTemporalEnvelope(input, options) {
    const opts = input || {};
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    const evaluatedAt =
      options && Number.isFinite(options.evaluatedAt)
        ? options.evaluatedAt
        : now;
    const errors = [];

    let observedAt = null;
    if (opts.observedAt !== undefined && opts.observedAt !== null) {
      const v = validateObservationTime(opts.observedAt, { now: evaluatedAt });
      if (v.ok) observedAt = v.time;
      else errors.push("observedAt:" + v.reason);
    }

    let receivedAt = now;
    if (opts.receivedAt !== undefined && opts.receivedAt !== null) {
      const v = validateObservationTime(opts.receivedAt, { now: evaluatedAt });
      if (v.ok) receivedAt = v.time;
      else errors.push("receivedAt:" + v.reason);
    } else {
      receivedAt = Math.min(now, evaluatedAt);
    }

    let expiresAt = null;
    if (opts.expiresAt !== undefined && opts.expiresAt !== null) {
      if (!_finiteMs(opts.expiresAt)) errors.push("expiresAt:invalid");
      else expiresAt = opts.expiresAt;
    }

    if (errors.length) return { ok: false, errors };

    return {
      ok: true,
      envelope: Object.freeze({
        observedAt, // null when the provider did not report one
        receivedAt,
        evaluatedAt,
        expiresAt,
        temporalContract: VERSION,
      }),
    };
  }

  // Cache-read / snapshot-reconstruction safe re-stamp: preserves
  // observedAt and expiresAt EXACTLY as originally admitted, updates
  // receivedAt only. This is the only sanctioned way to record that
  // cached data was served again; it never refreshes evidence time
  // (invariant 6).
  function stampReceipt(envelope, receivedAt, options) {
    if (!envelope || typeof envelope !== "object") {
      return { ok: false, errors: ["envelope:missing"] };
    }
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    const v = validateObservationTime(
      receivedAt === undefined ? now : receivedAt,
      { now },
    );
    if (!v.ok) return { ok: false, errors: ["receivedAt:" + v.reason] };
    return {
      ok: true,
      envelope: Object.freeze({
        observedAt: envelope.observedAt ?? null,
        receivedAt: v.time,
        evaluatedAt:
          envelope.evaluatedAt ?? Math.min(now, v.time),
        expiresAt: envelope.expiresAt ?? null,
        temporalContract: envelope.temporalContract || VERSION,
        receiptCount: (envelope.receiptCount || 0) + 1,
      }),
    };
  }

  // Pure freshness: decay over windowMs, evaluated AT evaluatedAt.
  // - unknown observedAt → null (unknown stays unknown, never 0 and
  //   never 1)
  // - future-dated beyond skew tolerance → 0 (impossible observation
  //   earns no freshness credit)
  // - future within tolerance → 1 (clock drift, treated as current)
  function computeFreshnessAt(observedAt, windowMs, evaluatedAt) {
    if (!_finiteMs(observedAt)) return null;
    if (
      !Number.isFinite(windowMs) ||
      windowMs <= 0 ||
      !_finiteMs(evaluatedAt)
    ) {
      return null;
    }
    const ageMs = evaluatedAt - observedAt;
    if (ageMs >= 0) {
      return Math.min(1, Math.max(0, 1 - ageMs / windowMs));
    }
    return -ageMs <= CLOCK_SKEW_TOLERANCE_MS ? 1 : 0;
  }

  function isExpiredAt(envelope, atMs) {
    if (!envelope || envelope.expiresAt === null || envelope.expiresAt === undefined) {
      return false;
    }
    if (!_finiteMs(atMs)) return false;
    return atMs >= envelope.expiresAt;
  }

  W.temporalIntegrity = Object.freeze({
    VERSION,
    CLOCK_SKEW_TOLERANCE_MS,
    validateObservationTime,
    createTemporalEnvelope,
    stampReceipt,
    computeFreshnessAt,
    isExpiredAt,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.temporalIntegrity;
  }
})();

if (typeof console !== "undefined") {
  console.log("[TemporalIntegrity] Module loaded — observedAt never fabricated, freshness needs a clock.");
}

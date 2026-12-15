// ===============================================================
//          Temporal Integrity — observation time quadruple
// ===============================================================
// WP-01C (engineering programme, 2026-12-15).
// WP-01E (2026-12-16): explicit evaluation modes.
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
// EVALUATION MODES (WP-01E):
//   live        — interactive evaluation against the wall clock. A
//                 future-dated instant within CLOCK_SKEW_TOLERANCE_MS
//                 is treated as current clock drift (documented
//                 policy, unchanged).
//   historical  — point-in-time (replay) evaluation at an EXPLICIT
//                 evaluatedAt clock. Strict: observedAt and receivedAt
//                 must be <= evaluatedAt. A future observation is
//                 rejected even one millisecond past the clock — the
//                 five-minute skew tolerance is a LIVE-clock concept
//                 and does not apply. Nothing is clamped to the
//                 evaluation clock. When the receipt time is unknown,
//                 receivedAt is null (uncertainty preserved) and the
//                 envelope is NOT point-in-time verified — it must
//                 never be represented as verified history.
//   Callers that replay history MUST pass mode "historical".
//   Default is "live" so existing interactive callers are unaffected.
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
// WP-01E DEFECTS REPLACED (reproduced on f0689ba):
//   - createTemporalEnvelope fabricated a receipt time for replay
//     clocks with `receivedAt = Math.min(now, evaluatedAt)` — a
//     historical record that never existed was invented whenever the
//     caller omitted receivedAt.
//   - stampReceipt fabricated evaluatedAt the same way.
//   - No way to distinguish live from point-in-time evaluation, so
//     replay consumers silently inherited live skew tolerance.
//
// INVARIANTS (programme §4):
//   6. Receiving cached data does not make it fresh — no function
//      here mutates observedAt; stampReceipt() changes receivedAt
//      only and freshness is always a pure function of (observedAt,
//      window, evaluatedAt).
//   9. Historical evaluation must never consume future information —
//      every freshness/expiry judgment takes an explicit evaluatedAt
//      and (in historical mode) enforces observedAt/receivedAt <=
//      evaluatedAt without tolerance or clamping.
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
  // far in the future (relative to the LIVE evaluation clock) are
  // treated as current-time drift, not rejected. Beyond it, they are
  // invalid. The tolerance NEVER applies to historical evaluation.
  const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

  // Explicit evaluation modes (WP-01E). "live" is the default for
  // interactive callers; "historical" is strict point-in-time.
  const EVALUATION_MODE = Object.freeze({
    LIVE: "live",
    HISTORICAL: "historical",
  });

  function _finiteMs(value) {
    return (
      typeof value === "number" && Number.isInteger(value) && value > 0
    );
  }

  function _modeOf(options) {
    return options && options.mode === EVALUATION_MODE.HISTORICAL
      ? EVALUATION_MODE.HISTORICAL
      : EVALUATION_MODE.LIVE;
  }

  // The clock a historical evaluation is judged against. Historical
  // mode FAILS CLOSED when no explicit evaluation clock is supplied:
  // falling back to the wall clock would silently turn a replay into
  // a live evaluation (exactly what invariant 9 forbids).
  function _historicalClock(options) {
    if (!options) return null;
    if (Number.isFinite(options.evaluatedAt)) return options.evaluatedAt;
    // `now` doubles as the evaluation clock when a caller passes a
    // single injected clock value (the established convention in
    // observations.history / calibration.forAsset).
    if (Number.isFinite(options.now)) return options.now;
    return null;
  }

  // Validate one instant against an explicit evaluation clock.
  // Returns { ok, time, futureWithinTolerance } or
  // { ok:false, reason: "invalid" | "future" }.
  //
  // mode "live" (default): judged against `now` with the documented
  //   skew tolerance.
  // mode "historical": judged against the explicit evaluation clock
  //   with ZERO tolerance — value must be <= evaluatedAt exactly.
  //   A missing evaluation clock fails closed (ok:false).
  function validateObservationTime(value, options) {
    const mode = _modeOf(options);
    if (mode === EVALUATION_MODE.HISTORICAL) {
      const at = _historicalClock(options);
      if (at === null) {
        return { ok: false, reason: "no-clock", time: null };
      }
      if (!_finiteMs(value)) {
        return { ok: false, reason: "invalid", time: null };
      }
      if (value > at) {
        // STRICT: even one millisecond past the evaluation clock is
        // future information and must not enter replay.
        return { ok: false, reason: "future", time: value };
      }
      return { ok: true, time: value, futureWithinTolerance: false };
    }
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
  //
  // mode "live" (default): missing receivedAt is `now` (honest live
  //   receipt). Skew tolerance applies to supplied instants.
  // mode "historical": observedAt and receivedAt must be <= the
  //   explicit evaluatedAt (strict, no tolerance, no clamping). A
  //   missing receivedAt stays null — replay must NOT invent a
  //   receipt time that never existed (the WP-01E removal of
  //   `Math.min(now, evaluatedAt)`); the envelope records
  //   receiptKnown:false and pointInTimeVerified:false so the record
  //   cannot masquerade as verified history.
  function createTemporalEnvelope(input, options) {
    const opts = input || {};
    const mode = _modeOf(options);
    const errors = [];

    if (mode === EVALUATION_MODE.HISTORICAL) {
      const evaluatedAt = _historicalClock(options);
      if (evaluatedAt === null) {
        // Fail closed: a replay without an explicit clock would
        // otherwise silently evaluate against the wall clock.
        return { ok: false, errors: ["evaluatedAt:required"] };
      }

      let observedAt = null;
      if (opts.observedAt !== undefined && opts.observedAt !== null) {
        const v = validateObservationTime(opts.observedAt, {
          evaluatedAt,
          mode: EVALUATION_MODE.HISTORICAL,
        });
        if (v.ok) observedAt = v.time;
        else errors.push("observedAt:" + v.reason);
      }

      let receivedAt = null;
      let receiptKnown = false;
      if (opts.receivedAt !== undefined && opts.receivedAt !== null) {
        const v = validateObservationTime(opts.receivedAt, {
          evaluatedAt,
          mode: EVALUATION_MODE.HISTORICAL,
        });
        if (v.ok) {
          receivedAt = v.time;
          receiptKnown = true;
        } else {
          errors.push("receivedAt:" + v.reason);
        }
      }
      // No receivedAt in replay → receivedAt stays null. It is NEVER
      // fabricated from `now` or clamped to the evaluation clock.

      let expiresAt = null;
      if (opts.expiresAt !== undefined && opts.expiresAt !== null) {
        if (!_finiteMs(opts.expiresAt)) errors.push("expiresAt:invalid");
        else expiresAt = opts.expiresAt;
      }

      if (errors.length) return { ok: false, errors };

      // Point-in-time verification requires BOTH a known observation
      // time and a known receipt time, both within the evaluation
      // clock. Unknown observedAt (provider did not report one) or
      // unknown receipt preserves the uncertainty explicitly.
      const pointInTimeVerified = observedAt !== null && receiptKnown;

      return {
        ok: true,
        envelope: Object.freeze({
          observedAt,
          receivedAt, // null when the receipt time is unknown
          evaluatedAt,
          expiresAt,
          evaluationMode: EVALUATION_MODE.HISTORICAL,
          receiptKnown,
          pointInTimeVerified,
          temporalContract: VERSION,
        }),
      };
    }

    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    const evaluatedAt =
      options && Number.isFinite(options.evaluatedAt)
        ? options.evaluatedAt
        : now;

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
        evaluationMode: EVALUATION_MODE.LIVE,
        receiptKnown: true,
        temporalContract: VERSION,
      }),
    };
  }

  // Cache-read / snapshot-reconstruction safe re-stamp: preserves
  // observedAt and expiresAt EXACTLY as originally admitted, updates
  // receivedAt only. This is the only sanctioned way to record that
  // cached data was served again; it never refreshes evidence time
  // (invariant 6).
  //
  // mode "live" (default): a missing evaluatedAt on a legacy envelope
  //   becomes `now` — the receipt's own evaluation instant — never the
  //   WP-01E-forbidden `Math.min(now, receivedAt)` fabrication.
  // mode "historical": the envelope MUST already carry evaluatedAt
  //   (fail closed otherwise) and the new receipt must be <= that
  //   evaluation clock; a receipt after the replay point is rejected.
  function stampReceipt(envelope, receivedAt, options) {
    if (!envelope || typeof envelope !== "object") {
      return { ok: false, errors: ["envelope:missing"] };
    }
    const mode = _modeOf(options);
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();

    if (mode === EVALUATION_MODE.HISTORICAL) {
      const evaluatedAt = _historicalClock(
        options && Number.isFinite(options.evaluatedAt)
          ? options
          : { evaluatedAt: envelope.evaluatedAt },
      );
      if (evaluatedAt === null) {
        return { ok: false, errors: ["evaluatedAt:required"] };
      }
      const v = validateObservationTime(
        receivedAt === undefined ? now : receivedAt,
        { evaluatedAt, mode: EVALUATION_MODE.HISTORICAL },
      );
      if (!v.ok) return { ok: false, errors: ["receivedAt:" + v.reason] };
      return {
        ok: true,
        envelope: Object.freeze({
          observedAt: envelope.observedAt ?? null,
          receivedAt: v.time,
          evaluatedAt, // preserved exactly — never fabricated
          expiresAt: envelope.expiresAt ?? null,
          evaluationMode: EVALUATION_MODE.HISTORICAL,
          receiptKnown: true,
          pointInTimeVerified: (envelope.observedAt ?? null) !== null,
          temporalContract: envelope.temporalContract || VERSION,
          receiptCount: (envelope.receiptCount || 0) + 1,
        }),
      };
    }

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
        evaluatedAt: envelope.evaluatedAt ?? now,
        expiresAt: envelope.expiresAt ?? null,
        evaluationMode: envelope.evaluationMode || EVALUATION_MODE.LIVE,
        receiptKnown: true,
        temporalContract: envelope.temporalContract || VERSION,
        receiptCount: (envelope.receiptCount || 0) + 1,
      }),
    };
  }

  // Pure freshness: decay over windowMs, evaluated AT evaluatedAt.
  // - unknown observedAt → null (unknown stays unknown, never 0 and
  //   never 1)
  // - live mode (default): future-dated beyond skew tolerance → 0;
  //   within tolerance → 1 (clock drift, treated as current)
  // - historical mode: ANY future-dated instant past the evaluation
  //   clock earns no freshness credit — even one millisecond. The
  //   skew tolerance is a live-clock policy and does not exist in
  //   replay.
  function computeFreshnessAt(observedAt, windowMs, evaluatedAt, options) {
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
    if (_modeOf(options) === EVALUATION_MODE.HISTORICAL) {
      return 0; // strict: no tolerance in replay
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
    EVALUATION_MODE,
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

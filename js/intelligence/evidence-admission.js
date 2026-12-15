// ===============================================================
//        Evidence Admission Contract — canonical observations
// ===============================================================
// WP-01D (engineering programme, 2026-12-15).
//
// PURPOSE
//   One admission path for every metric observation that enters an
//   intelligence pipeline. An admitted observation carries its full
//   provenance and an explicit quality state; missing, invalid,
//   stale, conflicting and unavailable are distinct states and are
//   never interchanged.
//
//   {
//     observationId,
//     assetId,            // canonical (asset-identity.js) or null
//     poolId,             // canonical pool identity or null
//     metric,
//     value,              // strictly parsed; null when unknown
//     unit,
//     source,
//     sourceReference,
//     observedAt,         // provider time; null stays null
//     receivedAt,
//     evaluatedAt,
//     expiresAt,
//     quality,            // observed|missing|invalid|stale|conflicting|unavailable|unverified
//     methodologyVersion
//   }
//
// WP-01C (2026-12-15) adds a seventh quality state, UNVERIFIED, and a
// valueProvenance input:
//   Some upstream layers (today: the Worker discovery payload, whose
//   `liquidity` field is produced by `Number(x) || 0`) convert MISSING
//   provider values into numeric zero before Weaver ever sees them.
//   Browser-side code cannot reconstruct what the provider actually
//   reported. A zero whose provenance does not establish that the
//   provider reported zero is therefore admitted with quality
//   "unverified" — the value is kept (never laundered into null, and
//   never laundered into a verified observation), but it must not be
//   consumed as verified security or market evidence. Upstream repair
//   (stop zero-filling at the Worker) is tracked for WP-02.
//
// NON-GOALS
//   - No scoring weights, no confidence arithmetic (types.js
//     computeConfidence remains the single confidence authority).
//   - No persistence, no network, no clock reads other than an
//     injected/optional evaluation clock.
//
// IDENTITY
//   observationId is a deterministic digest of the canonical
//   observation fields (FNV-1a over the identity string), so the
//   same admitted fact always yields the same id — required for
//   deduplication and historical replay. It is a bookkeeping
//   identity, not a security primitive.
// ===============================================================

(function () {
  // Environment-safe root: browser (window), Worker/Node (globalThis)
  // or bare CommonJS sandbox — no top-level bindings that would
  // collide inside the concatenated bundle.
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.evidenceAdmission = W.evidenceAdmission || {};

  const VERSION = "weaver-observation-v1";

  const QUALITY = Object.freeze({
    OBSERVED: "observed",       // value admitted with provenance
    MISSING: "missing",         // no value reported
    INVALID: "invalid",         // value reported but out of domain
    STALE: "stale",             // value admitted but past expiresAt
    CONFLICTING: "conflicting", // independent observations disagree
    UNAVAILABLE: "unavailable", // provider/source could not answer
    UNVERIFIED: "unverified",   // value present but provenance does not
                                // establish it as an observed fact
                                // (e.g. ambiguous upstream zero, WP-01C)
  });

  const _POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  function _hasPollutionKey(obj, depth) {
    const d = depth || 0;
    if (d > 8) return true;
    if (!obj || typeof obj !== "object") return false;
    for (const k of Object.keys(obj)) {
      if (_POLLUTION_KEYS.has(k)) return true;
      if (obj[k] && typeof obj[k] === "object" && _hasPollutionKey(obj[k], d + 1)) {
        return true;
      }
    }
    return false;
  }

  // Deterministic 32-bit FNV-1a, hex-encoded. Bookkeeping identity
  // for observations; not collision-hardened for adversarial input.
  function _fnv1aHex(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return ("00000000" + hash.toString(16)).slice(-8);
  }

  function _validatorFor(valueKind) {
    const N = W.numericIntegrity;
    if (!N) return null;
    switch (valueKind) {
      case "price":
        return N.parsePositiveNumber;
      case "nonNegative":
        return N.parseNonNegativeNumber;
      case "nonNegativeInteger":
        return N.parseNonNegativeInteger;
      case "signed":
        return N.parseSignedNumber;
      case "confidence":
        return N.parseUnitInterval;
      case "timestamp":
        return (v, o) => N.parseTimestampMs(v, o);
      case "flag":
        return N.parseTriStateFlag;
      default:
        return null;
    }
  }

  // Admit one observation. options: { now, evaluatedAt }.
  // Never throws; returns a frozen admission result:
  //   { ok:true, observation } or { ok:false, errors:[...] }.
  function admitObservation(input, options) {
    if (!input || typeof input !== "object" || _hasPollutionKey(input)) {
      return { ok: false, errors: ["input:invalid"] };
    }
    const opts = options || {};
    const now = Number.isFinite(opts.now) ? opts.now : Date.now();
    const evaluatedAt = Number.isFinite(opts.evaluatedAt)
      ? opts.evaluatedAt
      : now;
    const errors = [];

    if (typeof input.metric !== "string" || !input.metric.trim()) {
      errors.push("metric:required");
    }
    if (typeof input.source !== "string" || !input.source.trim()) {
      errors.push("source:required");
    }
    if (
      typeof input.methodologyVersion !== "string" ||
      !input.methodologyVersion.trim()
    ) {
      errors.push("methodologyVersion:required");
    }
    if (errors.length) return { ok: false, errors };

    // ── Canonical identity (token) and optional pool identity ──
    let assetId = null;
    let unresolved = null;
    if (input.assetIdentity && typeof input.assetIdentity === "object") {
      assetId = input.assetIdentity.assetId || null;
    } else if (input.assetId && typeof input.assetId === "string") {
      const parsed = W.assetIdentity
        ? W.assetIdentity.parseAssetIdentity(input.assetId)
        : null;
      if (parsed) assetId = parsed.assetId;
      else errors.push("assetId:malformed");
    } else {
      // No usable identity → quarantine, never guess chain/contract.
      unresolved = W.assetIdentity
        ? W.assetIdentity.createUnresolvedIdentity(
            input.unresolvedReason || "missing chain and contract",
            input.symbol,
          )
        : null;
    }

    let poolId = null;
    if (input.pool) {
      const pool = W.assetIdentity
        ? W.assetIdentity.createPoolIdentity(input.pool)
        : null;
      if (pool) poolId = pool.poolId;
      else errors.push("pool:malformed");
    }

    // ── Strict numeric admission by declared domain ─────────────
    const validator =
      _validatorFor(input.valueKind) ||
      (input.valueKind ? null : W.numericIntegrity.parseFiniteNumber);
    if (!validator) {
      return { ok: false, errors: ["valueKind:unknown"] };
    }
    const parsedValue =
      input.value === undefined || input.value === null
        ? null
        : validator(input.value, { now: evaluatedAt });

    let quality;
    if (input.sourceReported === false) {
      quality = QUALITY.UNAVAILABLE; // provider could not answer
    } else if (input.value === undefined || input.value === null) {
      quality = QUALITY.MISSING;
    } else if (parsedValue === null) {
      quality = QUALITY.INVALID;
    } else if (
      parsedValue === 0 &&
      input.valueProvenance === "worker-normalized"
    ) {
      // WP-01C ambiguous-upstream-zero containment (C.4): a zero that
      // an upstream normalizer may have substituted for a missing
      // provider value is not an established observation. The value is
      // preserved but marked unverified — it must never be consumed as
      // verified security or market evidence. Genuine zeros reported
      // directly by a provider (valueProvenance "provider-reported" or
      // unset) keep quality "observed".
      quality = QUALITY.UNVERIFIED;
    } else {
      quality = QUALITY.OBSERVED;
    }

    // ── Temporal envelope (observedAt never fabricated) ─────────
    const T = W.temporalIntegrity;
    let envelope = null;
    if (T) {
      const built = T.createTemporalEnvelope(
        {
          observedAt: input.observedAt,
          receivedAt: input.receivedAt,
          expiresAt: input.expiresAt,
        },
        { now, evaluatedAt },
      );
      if (built.ok) envelope = built.envelope;
      else return { ok: false, errors: built.errors };
    }

    // Freshness-policy expiration turns an observed value stale.
    if (
      envelope &&
      T.isExpiredAt(envelope, evaluatedAt) &&
      quality === QUALITY.OBSERVED
    ) {
      quality = QUALITY.STALE;
    }

    if (input.conflictingWith !== undefined) {
      quality = QUALITY.CONFLICTING;
    }

    const observation = {
      observationId:
        "obs-" +
        _fnv1aHex(
          JSON.stringify([
            assetId,
            poolId,
            input.metric,
            parsedValue,
            input.unit ?? null,
            input.source,
            envelope ? envelope.observedAt : null,
            envelope ? envelope.receivedAt : null,
            quality,
          ]),
        ),
      assetId,
      poolId,
      metric: input.metric,
      value: parsedValue, // null when missing/invalid — never 0
      unit: typeof input.unit === "string" ? input.unit : null,
      source: input.source,
      sourceReference:
        typeof input.sourceReference === "string"
          ? input.sourceReference
          : null,
      observedAt: envelope ? envelope.observedAt : null,
      receivedAt: envelope ? envelope.receivedAt : null,
      evaluatedAt: envelope ? envelope.evaluatedAt : evaluatedAt,
      expiresAt: envelope ? envelope.expiresAt : null,
      quality,
      methodologyVersion: input.methodologyVersion,
      valueProvenance:
        typeof input.valueProvenance === "string"
          ? input.valueProvenance
          : "provider-reported",
      admissionContract: VERSION,
    };
    if (unresolved) observation.unresolvedIdentity = unresolved;

    return { ok: true, observation: Object.freeze(observation) };
  }

  // Non-destructive quarantine for legacy records whose identity
  // information is insufficient. The original record is preserved
  // untouched (frozen shallow copy); nothing is inferred.
  function quarantineLegacyRecord(record, options) {
    const opts = options || {};
    if (!record || typeof record !== "object" || _hasPollutionKey(record)) {
      return { ok: false, errors: ["record:invalid"] };
    }
    return {
      ok: true,
      quarantine: Object.freeze({
        quarantined: true,
        reason: String(opts.reason || "insufficient identity information"),
        quarantinedAt:
          Number.isFinite(opts.now) || typeof opts.now === "number"
            ? opts.now
            : Date.now(),
        preservedRecord: Object.freeze(Object.assign({}, record)),
        assetId: null,
        quarantineContract: VERSION,
      }),
    };
  }

  W.evidenceAdmission = Object.freeze({
    VERSION,
    QUALITY,
    admitObservation,
    quarantineLegacyRecord,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.evidenceAdmission;
  }
})();

if (typeof console !== "undefined") {
  console.log("[EvidenceAdmission] Module loaded — six quality states, no fabrication.");
}

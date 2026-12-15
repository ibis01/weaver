// ===============================================================
//        Evidence Admission Contract — canonical observations
// ===============================================================
// WP-01D (engineering programme, 2026-12-15).
// WP-01E (2026-12-16): one canonical identity boundary; identity
//   resolution fails closed; provenance is never presumed.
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
// WP-01E IDENTITY BOUNDARY (replaces the WP-01D dual path):
//   The previous contract canonicalized `input.assetId` (string) via
//   parseAssetIdentity but took `input.assetIdentity.assetId` (object)
//   VERBATIM — an unparseable, conflicting or even garbage identity
//   string inside an object sailed into the observation unchecked.
//   Worse, identity-resolution errors were pushed onto the error list
//   but the admission STILL RETURNED ok:true — a fail-open boundary.
//   WP-01E replaces this with ONE canonical resolution path:
//     - identity strings AND identity objects are re-parsed through
//       the asset-identity authority (parseAssetIdentity /
//       createAssetIdentity);
//     - a flat chainId+contractAddress is canonicalized and must AGREE
//       with any identity supplied alongside it — contradictions are
//       rejected;
//     - object-vs-string conflicts are rejected;
//     - malformed canonical identifiers are rejected (ok:false);
//     - token and pool identities are validated separately and a
//       cross-chain token/pool pair is rejected;
//     - records with NO usable identity information keep the WP-01C
//       quarantine behaviour (unresolved marker, assetId null — the
//       legacy path; nothing is inferred, never Ethereum-defaulted);
//     - an unresolved identity is never verified asset-specific
//       evidence (assetId stays null; consumers must treat it as
//       asset-independent only when their metric contract permits).
//   Market-wide observations MAY omit identity entirely — their
//   admission carries the explicit unresolved marker instead of a
//   guessed asset.
//
// WP-01E PROVENANCE:
//   An OMITTED valueProvenance is recorded as "unspecified". The
//   previous default promoted unattributed values to
//   "provider-reported" — a provenance claim nobody made. Only an
//   explicit "provider-reported" qualifies a zero as observed; a zero
//   with unspecified provenance is unverified (containment above).
//
// WP-01E STABLE OBSERVATION IDENTITY:
//   observationId digests ONLY the observation's content identity
//   (asset, pool, metric, value, unit, source, observedAt).
//   receivedAt and quality were removed from the digest: re-receiving
//   the same cached observation (re-stamped receipt) or re-evaluating
//   it after freshness expiry must yield the SAME id, or dedup and
//   historical replay would see a different fact every time.
//
// WP-01E EVALUATION MODES:
//   options.mode "live" (default) or "historical" (strict
//   point-in-time; see temporal.js). Historical admission REQUIRES an
//   explicit evaluatedAt and fails closed without one; a missing
//   receipt stays null (receiptKnown:false) and the observation is
//   NOT point-in-time verified. Temporal-integrity and
//   asset-identity modules are REQUIRED dependencies: when either is
//   missing, admission fails closed instead of admitting unvalidated
//   records.
//
// NON-GOALS
//   - No scoring weights, no confidence arithmetic (types.js
//     computeConfidence remains the single confidence authority).
//   - No persistence, no network, no clock reads other than an
//     injected/optional evaluation clock.
//
// IDENTITY
//   observationId is a deterministic digest of the canonical
//   observation content (FNV-1a over the identity string), so the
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

  // ── WP-01E: ONE canonical identity resolution path ──────────
  // Accepts identity as a canonical string (input.assetId), an
  // identity object (input.assetIdentity: { assetId } or
  // { chainId, address }), and/or flat metadata (input.chainId +
  // input.contractAddress). Everything is re-parsed through the
  // asset-identity authority; every source must AGREE. Returns
  // { ok, assetId, poolId, unresolved, errors }.
  //   ok:true  → usable identity resolved (assetId set) OR no identity
  //              information at all (unresolved quarantine marker;
  //              legacy records stay quarantined, never guessed).
  //   ok:false → identity information was supplied but is malformed,
  //              self-contradictory, or cross-chain inconsistent. The
  //              caller MUST fail the admission — no fail-open.
  function resolveAdmissionIdentity(input) {
    const A = W.assetIdentity;
    if (
      !A ||
      typeof A.parseAssetIdentity !== "function" ||
      typeof A.createAssetIdentity !== "function" ||
      typeof A.createUnresolvedIdentity !== "function"
    ) {
      // Fail closed: without the identity authority nothing can be
      // validated and no quarantine marker can be built.
      return { ok: false, assetId: null, poolId: null, unresolved: null, errors: ["assetIdentity:module-missing"] };
    }
    const errors = [];

    // ── Pool identity (validated separately from the token) ──
    let poolId = null;
    let poolChain = null;
    if (input.pool && typeof input.pool === "object") {
      const pool = A.createPoolIdentity(input.pool);
      if (pool) {
        poolId = pool.poolId;
        poolChain = pool.chainId;
      } else {
        errors.push("pool:malformed");
      }
    }
    if (typeof input.poolId === "string" && input.poolId.trim()) {
      const parsedPool = A.parseAssetIdentity(input.poolId);
      if (parsedPool && parsedPool.kind === "pool") {
        if (poolId && poolId !== parsedPool.poolId) {
          errors.push("pool:conflicting");
        } else {
          poolId = parsedPool.poolId;
          poolChain = parsedPool.chainId;
        }
      } else {
        errors.push("poolId:malformed");
      }
    }

    // ── Token identity from every supplied source ─────────
    const candidates = [];

    if (typeof input.assetId === "string" && input.assetId.trim()) {
      const parsed = A.parseAssetIdentity(input.assetId);
      if (parsed && parsed.kind !== "pool") {
        candidates.push({ assetId: parsed.assetId, kind: parsed.kind, chainId: parsed.chainId, via: "assetId:string" });
      } else {
        errors.push("assetId:malformed");
      }
    }

    const obj =
      input.assetIdentity && typeof input.assetIdentity === "object"
        ? input.assetIdentity
        : null;
    if (obj) {
      let objAssetId = null;
      if (typeof obj.assetId === "string" && obj.assetId.trim()) {
        // WP-01E: the object path is NO LONGER a bypass. The string
        // inside the object goes through the SAME canonical parse.
        const parsed = A.parseAssetIdentity(obj.assetId);
        if (parsed && parsed.kind !== "pool") objAssetId = parsed;
        else errors.push("assetIdentity:malformed");
      }
      const objMetaAddress = obj.address || obj.contractAddress || null;
      let objFromMeta = null;
      if (obj.chainId && objMetaAddress) {
        const built = A.createAssetIdentity({
          chainId: obj.chainId,
          address: objMetaAddress,
          symbol: typeof obj.symbol === "string" ? obj.symbol : null,
        });
        if (built) objFromMeta = built;
        else errors.push("assetIdentity:malformed");
      }
      if (objAssetId && objFromMeta && objAssetId.assetId !== objFromMeta.assetId) {
        // The object contradicts ITSELF (its assetId string does not
        // match its own chain/address metadata).
        errors.push("assetIdentity:conflicting");
      } else if (objAssetId) {
        candidates.push({ assetId: objAssetId.assetId, kind: objAssetId.kind, chainId: objAssetId.chainId, via: "assetIdentity:object" });
      } else if (objFromMeta) {
        candidates.push({ assetId: objFromMeta.assetId, kind: objFromMeta.kind, chainId: objFromMeta.chainId, via: "assetIdentity:metadata" });
      }
    }

    // ── Flat chain/contract metadata must agree with identity ──
    const flatChain = typeof input.chainId === "string" && input.chainId.trim() ? input.chainId : null;
    const flatAddress =
      typeof input.contractAddress === "string" && input.contractAddress.trim()
        ? input.contractAddress
        : typeof input.address === "string" && input.address.trim()
          ? input.address
          : null;
    if (flatChain && flatAddress) {
      const built = A.createAssetIdentity({
        chainId: flatChain,
        address: flatAddress,
        symbol: typeof input.symbol === "string" ? input.symbol : null,
      });
      if (built) {
        if (candidates.length && candidates[0].assetId !== built.assetId) {
          // Contradictory chain/contract metadata alongside a
          // resolved identity — never reconciled by guessing.
          errors.push("assetId:contradictory-metadata");
        } else {
          candidates.push({ assetId: built.assetId, kind: built.kind, chainId: built.chainId, via: "flat:metadata" });
        }
      } else {
        errors.push("assetId:malformed");
      }
    }

    // ── Cross-source agreement ────────────────────────────
    let assetId = null;
    if (candidates.length) {
      const first = candidates[0];
      const agreeing = candidates.every((c) => c.assetId === first.assetId);
      if (!agreeing) {
        errors.push("assetId:conflicting");
      } else {
        assetId = first.assetId;
        // Cross-chain token/pool consistency: a pool identity belongs
        // to exactly one chain; a token observation on a different
        // chain can never be verified against it.
        if (poolId && poolChain && first.chainId && poolChain !== first.chainId) {
          errors.push("pool:cross-chain");
        }
      }
    }

    if (errors.length) {
      return { ok: false, assetId: null, poolId: null, unresolved: null, errors };
    }

    if (!assetId) {
      // No usable identity information anywhere → quarantine marker;
      // nothing is inferred, no chain is defaulted (WP-01C).
      const unresolved = A.createUnresolvedIdentity(
        input.unresolvedReason || "missing chain and contract",
        input.symbol,
      );
      return { ok: true, assetId: null, poolId, unresolved, errors: [] };
    }

    return { ok: true, assetId, poolId, unresolved: null, errors: [] };
  }

  // Admit one observation. options: { now, evaluatedAt, mode }.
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
    const T = W.temporalIntegrity;
    if (!T || typeof T.createTemporalEnvelope !== "function") {
      // WP-01E fail-closed: without the temporal authority no
      // timestamp could be validated — admission must not proceed on
      // an unvalidated temporal envelope.
      return { ok: false, errors: ["temporal:module-missing"] };
    }
    const mode =
      opts.mode === T.EVALUATION_MODE.HISTORICAL
        ? T.EVALUATION_MODE.HISTORICAL
        : T.EVALUATION_MODE.LIVE;
    if (
      mode === T.EVALUATION_MODE.HISTORICAL &&
      !Number.isFinite(opts.evaluatedAt)
    ) {
      // Historical admission REQUIRES an explicit evaluation clock:
      // defaulting to the wall clock would silently turn replay into
      // a live evaluation.
      return { ok: false, errors: ["evaluatedAt:required"] };
    }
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

    // ── Canonical identity — ONE path, fail-closed (WP-01E) ──
    const identity = resolveAdmissionIdentity(input);
    if (!identity.ok) {
      // Malformed, conflicting or cross-chain identity data is a
      // hard rejection. The observation is never admitted with a
      // silently-dropped identity (the WP-01D fail-open).
      return { ok: false, errors: identity.errors };
    }
    const assetId = identity.assetId;
    const poolId = identity.poolId;
    const unresolved = identity.unresolved;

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
      input.valueProvenance !== "provider-reported"
    ) {
      // WP-01C ambiguous-upstream-zero containment (C.4), WP-01E
      // tightened: a zero is only an established observation when its
      // provenance EXPLICITLY says "provider-reported". A zero whose
      // provenance is "worker-normalized" (an upstream normalizer may
      // have substituted zero for a missing provider value) or
      // "unspecified" (WP-01E: nobody made a provenance claim) is not
      // an established observation. The value is preserved but marked
      // unverified — it must never be consumed as verified security or
      // market evidence. Genuine zeros reported directly by a provider
      // keep quality "observed".
      quality = QUALITY.UNVERIFIED;
    } else {
      quality = QUALITY.OBSERVED;
    }

    // ── Temporal envelope (observedAt never fabricated) ─────────
    // WP-01E: the evaluation mode flows through. Historical mode
    // enforces strict point-in-time validation (observedAt/receivedAt
    // <= evaluatedAt, no tolerance, no clamping) and preserves receipt
    // uncertainty (receivedAt null when unknown) instead of
    // fabricating `Math.min(now, evaluatedAt)`.
    let envelope = null;
    const built = T.createTemporalEnvelope(
      {
        observedAt: input.observedAt,
        receivedAt: input.receivedAt,
        expiresAt: input.expiresAt,
      },
      mode === T.EVALUATION_MODE.HISTORICAL
        ? { evaluatedAt, mode: T.EVALUATION_MODE.HISTORICAL }
        : { now, evaluatedAt },
    );
    if (built.ok) envelope = built.envelope;
    else return { ok: false, errors: built.errors };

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

    // WP-01E: stable content identity. The digest covers ONLY the
    // observation's content (asset, pool, metric, value, unit, source,
    // observedAt) — NOT receivedAt and NOT quality. Re-receiving the
    // same cached observation (re-stamped receipt) or re-evaluating it
    // after expiry must produce the SAME observationId, otherwise dedup
    // and historical replay would treat one fact as many.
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
      // WP-01E: an omitted provenance is recorded as "unspecified".
      // The previous default promoted unattributed values to
      // "provider-reported" — a claim nobody made.
      valueProvenance:
        typeof input.valueProvenance === "string"
          ? input.valueProvenance
          : "unspecified",
      admissionContract: VERSION,
    };
    if (unresolved) observation.unresolvedIdentity = unresolved;
    // WP-01E: point-in-time verification surface. In historical mode
    // the observation states whether its observation time AND receipt
    // time are both known and within the evaluation clock. Records
    // without that provenance must never be represented as verified
    // point-in-time evidence.
    if (envelope && envelope.evaluationMode === "historical") {
      observation.receiptKnown = envelope.receiptKnown === true;
      observation.pointInTimeVerified = envelope.pointInTimeVerified === true;
    }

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
    resolveAdmissionIdentity,
    quarantineLegacyRecord,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.evidenceAdmission;
  }
})();

if (typeof console !== "undefined") {
  console.log("[EvidenceAdmission] Module loaded — one canonical identity path, fail-closed, no fabricated provenance.");
}

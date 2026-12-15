// ===============================================================
//         Weaver Market Structure Observations
// ===============================================================
//
// Pure observation layer. Consumes a Shield assessment and a
// DexScreener pair, and produces a structured observation about
// market structure — holder concentration, liquidity lock status,
// and security flags.
//
// RELATIONSHIP TO SHIELD:
//   Shield classifies. This module observes. Shield's isHighRisk()
//   remains the single authority for the "high-risk" decision.
//   Market structure only produces measurements and indicators that
//   consumers (evidence drawer, gem cards) can surface as evidence.
//
// MISSING-DATA POLICY:
//   Every field is either a measured value or null. Null is never
//   coerced to zero, and a "status" derived from a missing value is
//   "unknown", never a default bucket. This matches the same
//   "unknown ≠ zero" contract enforced across the intelligence
//   layer.
//
// FLAG SHAPES:
//   EVM assessments carry boolean flags (isMintable, isHoneypot,
//   isProxy, isOwnerRenounced, isLpLocked). Solana assessments
//   carry object flags (mintable, freezable, closable,
//   metadataMutable, balanceMutable) where each is { active,
//   authority }. This module reads both shapes and reports the
//   boolean state uniformly; null when the underlying value is not
//   a boolean.
//
// TIME-SERIES:
//   This module produces a single observation per invocation. It
//   does not compute change5m / change15m / change1h — that requires
//   a persistent observation store, which is the trajectory module's
//   concern (a separate task). Consumers that want deltas must
//   persist observations themselves.
//
// WP-01C ADMISSION INTEGRATION (2026-12-15):
//   observe() now admits every metric through the canonical evidence
//   admission contract (W.evidenceAdmission) and attaches the full
//   admitted observation records on `observation.metrics`, with the
//   canonical asset/pool identity on `observation.assetId` /
//   `observation.poolId`. Each admitted metric preserves identity,
//   value, unit, source, source reference, observation timestamp,
//   receipt timestamp, quality state and methodology version.
//
//   Temporal policy: the observation time is the SAMPLE time supplied
//   by the caller (options.now — the moment the provider state was
//   actually sampled, e.g. the shield fetch/cache-entry time). It is
//   validated against the clock-skew tolerance; when no valid sample
//   time exists, observedAt is null and the observation MUST NOT be
//   persisted into a time series (the store enforces this). Receipt
//   time is recorded separately in receivedAt and never substitutes
//   for an unknown observation time.
//
//   WP-01E (2026-12-16): the previous fallback stamped Date.now() as
//   the sample time when the caller supplied neither an assessment
//   observation time nor options.now — receipt time masquerading as
//   observation time. The fallback is removed: with no honest sample
//   candidate, observedAt stays null (unknown stays unknown).
//   options.mode flows through to the admission contract ("historical"
//   = strict point-in-time envelope).
// ===============================================================

window.W = window.W || {};

W.marketStructure = (() => {
  const METHODOLOGY_VERSION = "market-structure-v1";

  // Concentration status is an INDICATOR, not a rule. The thresholds
  // are presentational aids, not a risk classification. Consumers
  // must phrase evidence like "top 10 hold 72% of supply" rather
  // than "concentrated = risky". The Shield high-risk predicate is
  // the only authority for the latter.
  function concentrationStatus(top10Pct) {
    if (!Number.isFinite(top10Pct)) return "unknown";
    if (top10Pct >= 60) return "concentrated";
    if (top10Pct >= 30) return "moderate";
    return "distributed";
  }

  // Liquidity lock status. null means "we did not determine this" —
  // never "unlocked by default".
  function liquidityStatus(hasLockedLp) {
    if (hasLockedLp === null || hasLockedLp === undefined) return "unknown";
    return hasLockedLp ? "locked" : "unlocked";
  }

  // Read a flag that may appear in either of two shapes:
  //   - direct boolean under one field name (EVM)
  //   - { active } object under a different field name (Solana)
  // Returns the boolean state, or null when neither shape yields
  // a boolean.
  function readFlag(flags, objectField, booleanField) {
    if (!flags || typeof flags !== "object") return null;
    const maybeObject = flags[objectField];
    if (maybeObject && typeof maybeObject === "object") {
      return typeof maybeObject.active === "boolean"
        ? maybeObject.active
        : null;
    }
    const maybeBoolean = flags[booleanField];
    return typeof maybeBoolean === "boolean" ? maybeBoolean : null;
  }

  // Admit one metric through the canonical evidence admission
  // contract. Returns the admitted observation record, or null when
  // the admission module is unavailable (legacy environments).
  function admitMetric(input, options) {
    const EA = W.evidenceAdmission;
    if (!EA || typeof EA.admitObservation !== "function") return null;
    const result = EA.admitObservation(input, options);
    return result && result.ok ? result.observation : null;
  }

  function canonicalIdentity(pair, options) {
    const A = W.assetIdentity;
    if (!A) return { assetId: null, poolId: null };
    let assetId = null;
    if (options && options.assetId) {
      assetId = options.assetId;
    } else if (pair && pair.identity && pair.identity.assetId) {
      assetId = pair.identity.assetId;
    } else if (
      pair &&
      pair.baseToken &&
      pair.baseToken.address &&
      pair.chainId
    ) {
      const identity = A.createAssetIdentity({
        chainId: pair.chainId,
        address: pair.baseToken.address,
        symbol: pair.baseToken.symbol,
      });
      assetId = identity ? identity.assetId : null;
    }
    let poolId = null;
    const poolAddress =
      pair && (pair.pairAddress || (pair.pair && pair.pair.pairAddress));
    if (
      poolAddress &&
      typeof poolAddress === "string" &&
      poolAddress !== "unknown" &&
      pair.chainId
    ) {
      const pool = A.createPoolIdentity({
        chainId: pair.chainId,
        poolAddress,
      });
      poolId = pool ? pool.poolId : null;
    }
    return { assetId, poolId };
  }

  function observe(assessment, pair, options) {
    if (!assessment || typeof assessment !== "object") return null;
    const opts = options || {};

    const holders =
      assessment.holders && typeof assessment.holders === "object"
        ? assessment.holders
        : null;

    const top10Pct =
      holders && Number.isFinite(holders.top10Pct) ? holders.top10Pct : null;

    const hasLockedLp =
      holders && typeof holders.hasLockedLp === "boolean"
        ? holders.hasLockedLp
        : null;

    const pairLiquidity =
      pair && pair.liquidity && Number.isFinite(pair.liquidity.usd)
        ? pair.liquidity.usd
        : null;

    const flags = assessment.flags || {};

    // ── WP-01C temporal envelope ─────────────────────────────
    // Sample time = when the provider state was actually sampled
    // (caller-supplied: the shield fetch / cache-entry time). Validated
    // against the clock-skew tolerance; future drift within tolerance
    // is preserved, anything invalid or beyond tolerance leaves
    // observedAt null (and the observation un-persistable). Receipt
    // time is separate and never substitutes for an unknown sample
    // time.
    const T = W.temporalIntegrity;
    const evalNow =
      Number.isFinite(opts.now) ? opts.now : Date.now();
    let observedAt = null;
    const _validateTime = (t) => {
      if (!T || typeof T.validateObservationTime !== "function") {
        // Graceful degradation when the temporal module is absent:
        // accept a finite positive sample time, never fabricate one.
        return Number.isFinite(t) && t > 0
          ? { ok: true, time: t }
          : { ok: false };
      }
      return T.validateObservationTime(t, { now: evalNow });
    };
    // Sample-time precedence: an explicit provider observation time on
    // the assessment wins; otherwise the caller-supplied sample time
    // (shield fetch / cache-entry time). WP-01E: there is NO wall-clock
    // fallback — when neither candidate exists the sample time is
    // UNKNOWN and observedAt stays null (receipt time is never
    // substituted for an unknown observation time). All candidates
    // pass the same clock-skew gate; an invalid or impossible time
    // leaves observedAt null so the observation cannot enter a time
    // series.
    const sampleCandidate = Number.isFinite(assessment.observedAt)
      ? assessment.observedAt
      : Number.isFinite(opts.now)
        ? opts.now
        : null;
    const _v = sampleCandidate === null ? { ok: false } : _validateTime(sampleCandidate);
    if (_v.ok) observedAt = _v.time;
    const receivedAt = evalNow;

    // ── WP-01C canonical identity ────────────────────────────
    const { assetId, poolId } = canonicalIdentity(pair, opts);

    // ── WP-01C per-metric canonical admission ────────────────
    // Every metric is admitted through the evidence admission
    // contract, preserving identity, value, unit, source, source
    // reference, observation/receipt timestamps, quality state and
    // methodology version. The liquidity provenance flows from the
    // caller: pairs built from the Worker discovery snapshot carry
    // liquidity.provenance "worker-normalized" when the Worker may
    // have substituted zero for a missing provider value (WP-02
    // tracks the upstream repair).
    const valueProvenance =
      (opts.valueProvenance) ||
      (pair && pair.liquidity && pair.liquidity.provenance) ||
      "provider-reported";
    // WP-01E: the evaluation mode flows into admission ("historical"
    // = strict point-in-time envelope; live = documented tolerance).
    const admissionOpts =
      opts.mode === "historical"
        ? { evaluatedAt: receivedAt, mode: "historical" }
        : { now: receivedAt, evaluatedAt: receivedAt };
    const sourceName = holders?.source || "unavailable";
    const metrics = {
      concentrationTop10Pct: admitMetric(
        {
          assetId,
          poolId,
          metric: "market_structure.concentration.top10Pct",
          value: top10Pct,
          valueKind: "nonNegative",
          unit: "percent",
          source: sourceName,
          sourceReference: "goplus:holders",
          observedAt,
          receivedAt,
          methodologyVersion: METHODOLOGY_VERSION,
          valueProvenance,
        },
        admissionOpts,
      ),
      liquidityUsd: admitMetric(
        {
          assetId,
          poolId,
          metric: "market_structure.liquidity.usd",
          value: pairLiquidity,
          valueKind: "nonNegative",
          unit: "usd",
          source: "dexscreener",
          sourceReference: pair && pair.url ? pair.url : null,
          observedAt,
          receivedAt,
          methodologyVersion: METHODOLOGY_VERSION,
          valueProvenance,
        },
        admissionOpts,
      ),
      holderCount: admitMetric(
        {
          assetId,
          poolId,
          metric: "market_structure.holders.count",
          value: holders ? holders.count : null,
          valueKind: "nonNegativeInteger",
          unit: "count",
          source: sourceName,
          sourceReference: "goplus:holders",
          observedAt,
          receivedAt,
          methodologyVersion: METHODOLOGY_VERSION,
          valueProvenance,
        },
        admissionOpts,
      ),
    };

    return {
      concentration: {
        top10Pct,
        top10Wallets: holders ? holders.top10 : null,
        status: concentrationStatus(top10Pct),
      },
      liquidity: {
        usd: pairLiquidity,
        lpCount: holders ? holders.lpCount : null,
        lockedLpCount: holders ? holders.lockedLpCount : null,
        status: liquidityStatus(hasLockedLp),
      },
      flags: {
        // mintable has two shapes:
        //   EVM:    flags.isMintable — a boolean
        //   Solana: flags.mintable   — { active, authority }
        mintable: readFlag(flags, "mintable", "isMintable"),
        // EVM-only flags.
        honeypot:
          typeof flags.isHoneypot === "boolean" ? flags.isHoneypot : null,
        proxy: typeof flags.isProxy === "boolean" ? flags.isProxy : null,
        ownerRenounced:
          typeof flags.isOwnerRenounced === "boolean"
            ? flags.isOwnerRenounced
            : null,
        // Solana-only flags. Different shape on the Solana assessment.
        freezable: readFlag(flags, "freezable", "freezable"),
        balanceMutable: readFlag(flags, "balanceMutable", "balanceMutable"),
      },
      holderCount: holders ? holders.count : null,
      source: holders?.source || "unavailable",
      methodologyVersion: METHODOLOGY_VERSION,
      // WP-01C: honest sample time — null when unknown, never the
      // wall clock as a substitute. Time-series persistence is gated
      // on this field by the observation store.
      observedAt,
      receivedAt,
      assetId,
      poolId,
      metrics,
      admissionContract: W.evidenceAdmission
        ? W.evidenceAdmission.VERSION
        : null,
    };
  }

  // Human-readable one-line summary, suitable for an evidence drawer
  // or gem card. Does not classify; states what was measured.
  function summarise(observation) {
    if (!observation) return null;
    const parts = [];
    const c = observation.concentration;
    if (c && Number.isFinite(c.top10Pct)) {
      parts.push(`Top 10 hold ${c.top10Pct.toFixed(1)}% (${c.status})`);
    } else {
      parts.push("Holder concentration: unknown");
    }
    const l = observation.liquidity;
    if (l && l.status !== "unknown") {
      parts.push(`LP ${l.status}`);
    } else {
      parts.push("LP lock: unknown");
    }
    return parts.join(" · ");
  }

  // Human-readable one-line summary of a trajectory object.
  // Returns null when no delta is available — the caller omits the
  // row rather than printing placeholder noise.
  //
  // Format: "Top 10 ↑ 3.1% 5m · Holders ↑ 12 5m · Liquidity ↓ 8.5% 5m"
  //
  // For each metric, the shortest available interval wins
  // (5m > 15m > 1h). Deltas with direction "unknown" are skipped.
  // Arrows: ↑ rising, ↓ falling, → stable.
  function summariseTrajectory(trajectory) {
    if (!trajectory || typeof trajectory !== "object") return null;

    function pickDelta(metric) {
      if (!metric || typeof metric !== "object") return null;
      for (const key of ["change5m", "change15m", "change1h"]) {
        const d = metric[key];
        if (d && typeof d.direction === "string" && d.direction !== "unknown") {
          return { ...d, interval: key.replace("change", "") };
        }
      }
      return null;
    }

    function arrow(direction) {
      if (direction === "rising") return "↑";
      if (direction === "falling") return "↓";
      return "→";
    }

    const parts = [];

    const conc = pickDelta(trajectory.concentration?.top10Pct);
    if (conc && Number.isFinite(conc.percent)) {
      parts.push(
        `Top 10 ${arrow(conc.direction)} ${Math.abs(conc.percent).toFixed(1)}% ${conc.interval}`,
      );
    }

    const holders = pickDelta(trajectory.holderCount);
    if (holders && Number.isFinite(holders.absolute)) {
      parts.push(
        `Holders ${arrow(holders.direction)} ${Math.abs(holders.absolute)} ${holders.interval}`,
      );
    }

    const liq = pickDelta(trajectory.liquidity?.usd);
    if (liq && Number.isFinite(liq.percent)) {
      parts.push(
        `Liquidity ${arrow(liq.direction)} ${Math.abs(liq.percent).toFixed(1)}% ${liq.interval}`,
      );
    }

    if (!parts.length) return null;
    return parts.join(" · ");
  }

  return {
    observe,
    summarise,
    summariseTrajectory,
    METHODOLOGY_VERSION,
    // Exposed for tests only.
    _internal: { concentrationStatus, liquidityStatus, readFlag },
  };
})();

console.log("[MarketStructure] Module loaded.");

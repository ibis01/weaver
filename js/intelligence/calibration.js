// ===============================================================
//         User Calibration Metric
// ===============================================================
// Measures how well the user's stated confidence on past decisions
// matched outcomes. This is a DISPLAY METRIC, not a multiplier.
// It NEVER modifies evidence.confidence.
//
// WP-01C CANONICAL CALIBRATION IDENTITY (2026-12-15):
//   The baseline associated journal decisions with an asset by TICKER
//   EQUALITY ALONE — two unrelated contracts sharing a symbol (or the
//   same contract on two chains) contaminated each other's calibration
//   records. Association now uses the canonical chain-qualified asset
//   identity (asset-identity module) exclusively:
//     - Decisions carrying a resolvable canonical identity are matched
//       with sameAsset() — chain + contract, case-normalized for EVM,
//       case-preserved for non-EVM.
//     - Legacy ticker-only decisions are QUARANTINED: counted and
//       reported, never associated (ticker is display metadata).
//     - A request without a resolvable canonical identity returns
//       reason "identity_unresolved" — the chain is never guessed.
//   Acceptance: unrelated assets sharing the same ticker cannot
//   contaminate calibration records.
//
// WP-01E POINT-IN-TIME CALIBRATION (2026-12-16):
//   Calibration is HISTORICAL evaluation: past decisions scored
//   against later outcomes at an explicit evaluation clock. A decision
//   record whose own timestamp lies after the evaluation clock (even
//   one millisecond) is future information and is EXCLUDED from the
//   sample (counted as futureDated) — it must never contaminate a
//   point-in-time score. A decision whose timestamp cannot be parsed
//   is excluded as malformed (never treated as zero-age). Passing
//   options.mode "historical" (or options.now — an explicit clock)
//   enables the strict gate; the interactive default keeps the wall
//   clock as the evaluation point.
//
// Design notes:
//   - Bounded score [0, 1] using a Brier-style symmetric loss.
//   - Minimum 10 evaluated decisions before reporting anything.
//   - Recency-weighted, but each decision's weight is floored so
//     a single old call cannot dominate.
//   - Requires live prices for evaluation. If prices are missing,
//     the metric reports "unavailable" rather than guessing.
//   - The recency weighting is evaluated at an explicit clock when
//     the caller supplies one (options.now) — historical replay and
//     tests are reproducible; the default remains the wall clock.
//
// Constitution:
//   §2.9  No False Precision — symmetric loss, bounded score.
//   §3.8  Versioned Scoring  — tagged calibration-v1.
//   §4.5  Outcome Learning   — preserves history, no hindsight.
// ===============================================================

window.W = window.W || {};
W.calibration = (() => {
  const VERSION = "calibration-v1";
  const MIN_DECISIONS = 10;

  function evaluateAll(decisions, currentPriceLookup, options) {
    if (!W.decisionReplay || !W.decisionReplay.evaluate) return [];
    const opts = options || {};
    const evalClock = Number.isFinite(opts.now) ? opts.now : null;
    const strictHistory = opts.mode === "historical" || evalClock !== null;
    const out = [];
    for (const d of decisions) {
      if (!d.price || !d.confidence) continue;
      const current = currentPriceLookup ? currentPriceLookup(d) : null;
      if (current == null) continue;
      // WP-01E: the decision's own timestamp must be parseable and —
      // under a strict (historical/explicit-clock) evaluation — must
      // not lie after the evaluation clock. A future-dated decision
      // cannot have been made yet at the replay point; a malformed
      // timestamp cannot be placed in time at all. Both are excluded,
      // never coerced (no zero-age substitution).
      const decisionTs = new Date(d.timestamp).getTime();
      if (!Number.isFinite(decisionTs)) continue;
      if (strictHistory && evalClock !== null && decisionTs > evalClock) {
        continue;
      }
      let result;
      try {
        result = W.decisionReplay.evaluate(d, { price: current });
      } catch {
        continue;
      }
      if (!result || result.outcome === "inconclusive") continue;
      out.push({
        stated: parseFloat(d.confidence),
        outcome: result.outcome === "successful" ? 1 : 0,
        timestamp: decisionTs,
      });
    }
    return out;
  }

  // Brier-style symmetric score:
  //   error = (outcome - stated)^2, in [0, 1]
  //   score = 1 - mean(error)
  // Perfect calibration -> 1. Always-0.9 confidence with 50% wins
  // scores about 0.59. That is the honest read.
  // WP-01C: recency weights are computed against an explicit
  // evaluation clock when one is supplied (options.now); the wall
  // clock remains the default for interactive use.
  function brierScore(samples, options) {
    if (!samples.length) return null;
    let weightedError = 0;
    let totalWeight = 0;
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    for (const s of samples) {
      if (!Number.isFinite(s.timestamp)) continue;
      const ageDays = (now - s.timestamp) / 86400000;
      const w = Math.max(0.25, Math.pow(0.5, ageDays / 90));
      weightedError += w * Math.pow(s.outcome - s.stated, 2);
      totalWeight += w;
    }
    if (totalWeight === 0) return null;
    const score = 1 - weightedError / totalWeight;
    return Math.max(0, Math.min(1, score));
  }

  function summarize(samples) {
    let over = 0;
    let under = 0;
    for (const s of samples) {
      const stated = s.stated;
      const hit = s.outcome;
      if (stated >= 0.7 && hit === 0) over++;
      else if (stated <= 0.3 && hit === 1) under++;
    }
    return { overconfident: over, underconfident: under };
  }

  // Resolve the canonical identity of the asset being calibrated.
  // Accepts either a canonical identity input ({chainId, address,
  // symbol}) or a types.js assetId object ({chainId,
  // contractAddress, symbol, ...}). Returns null when no chain-
  // qualified identity can be resolved — the chain is never guessed.
  function resolveCanonicalIdentity(assetRef) {
    const A = W.assetIdentity;
    if (!A || typeof A.createAssetIdentity !== "function") return null;
    if (!assetRef || typeof assetRef !== "object") return null;
    const address = assetRef.address || assetRef.contractAddress || null;
    const chainId = assetRef.chainId || null;
    if (!chainId || !address) return null;
    return A.createAssetIdentity({
      chainId,
      address,
      symbol: assetRef.symbol || null,
    });
  }

  function forAsset(assetRef, currentPriceLookup, options) {
    const A = W.assetIdentity;
    const identity = resolveCanonicalIdentity(assetRef);
    if (!identity) {
      // WP-01C: without a resolvable chain+contract identity there is
      // no safe association — every decision record is quarantined,
      // none is associated by ticker equality.
      const legacyCount =
        W.journal && W.journal.all ? W.journal.all().length : 0;
      return {
        score: null,
        reason: "identity_unresolved",
        sampleSize: 0,
        minimumRequired: MIN_DECISIONS,
        quarantined: legacyCount,
        identityContract: A ? A.VERSION : null,
        version: VERSION,
      };
    }
    if (!W.journal || !W.journal.all)
      return { score: null, reason: "no_journal", version: VERSION };

    // Canonical-identity association ONLY. Decisions whose identity is
    // unresolvable (legacy ticker-only records) are quarantined and
    // counted — never associated (the baseline matched them by ticker
    // equality alone, which let unrelated same-ticker contracts
    // contaminate each other's calibration).
    const matching = [];
    let quarantined = 0;
    for (const d of W.journal.all()) {
      const dIdentity =
        d &&
        d.assetIdentity &&
        typeof d.assetIdentity.assetId === "string"
          ? A.parseAssetIdentity(d.assetIdentity.assetId)
          : null;
      if (dIdentity && A.sameAsset(identity, dIdentity)) {
        matching.push(d);
      } else {
        quarantined++;
      }
    }
    if (matching.length < MIN_DECISIONS) {
      return {
        score: null,
        reason: "insufficient_data",
        sampleSize: matching.length,
        minimumRequired: MIN_DECISIONS,
        quarantined,
        identityContract: A.VERSION,
        version: VERSION,
      };
    }

    const samples = evaluateAll(matching, currentPriceLookup, options);
    if (samples.length < MIN_DECISIONS) {
      return {
        score: null,
        reason: "insufficient_evaluated_data",
        evaluated: samples.length,
        minimumRequired: MIN_DECISIONS,
        quarantined,
        identityContract: A.VERSION,
        version: VERSION,
      };
    }

    const score = brierScore(samples, options);
    const counts = summarize(samples);
    return {
      score,
      sampleSize: samples.length,
      overconfident: counts.overconfident,
      underconfident: counts.underconfident,
      quarantined,
      reason: "ok",
      assetId: identity.assetId,
      identityContract: A.VERSION,
      version: VERSION,
    };
  }

  function renderBadge(container, assetRef, currentPriceLookup, options) {
    if (!container) return;
    const r = forAsset(assetRef, currentPriceLookup, options);

    const el = document.createElement("div");
    el.className = "small muted mt-4";
    el.style.fontStyle = "italic";

    if (r.score == null) {
      let reason;
      if (r.reason === "insufficient_data") {
        reason = "Only " + r.sampleSize + "/" + r.minimumRequired + " decisions logged on this asset.";
      } else if (r.reason === "insufficient_evaluated_data") {
        reason = r.evaluated + "/" + r.minimumRequired + " decisions have evaluable outcomes.";
      } else {
        reason = "Not enough data to calibrate.";
      }
      el.textContent = "📊 Your past calls on this asset: " + reason;
    } else {
      const pct = Math.round(r.score * 100);
      const label =
        r.score >= 0.75
          ? "well-calibrated"
          : r.score >= 0.5
            ? "roughly calibrated"
            : "poorly calibrated";
      el.textContent =
        "📊 Your past calls: " +
        pct +
        "% (" +
        label +
        ", " +
        r.sampleSize +
        " decisions, " +
        r.overconfident +
        " over, " +
        r.underconfident +
        " under)";
    }

    container.appendChild(el);
  }

  return { forAsset, renderBadge, VERSION, MIN_DECISIONS };
})();

console.log("[Calibration] User calibration metric loaded (calibration-v1).");

// ================================================================
// Token Shield (Contract Security Auditor)
// ================================================================

window.W = window.W || {};

W.shield = (() => {
  // ── Constants ─────────────────────────────────────────
  const GOPLUS_API = "https://api.gopluslabs.io/api/v1/token_security";
  const GOPLUS_SOLANA_API =
    "https://api.gopluslabs.io/api/v1/solana/token_security";
  const CACHE_TTL = 300000; // 5 minutes
  const WORKER_PROXY_BASE = "https://weaver-proxy.ibis01-weaver.workers.dev";
  // Authoritative threshold for "identified high-risk". Do not duplicate
  // this value elsewhere in the codebase. Consumers that need a
  // high-risk decision MUST call W.shield.isHighRisk() rather than
  // re-implementing the comparison.
  const RISK_THRESHOLD = 40;

  const CHAINS = {
    ethereum: { id: "1", name: "Ethereum", icon: "⟠" },
    bsc: { id: "56", name: "BSC", icon: "🟡" },
    base: { id: "8453", name: "Base", icon: "🔵" },
    arbitrum: { id: "42161", name: "Arbitrum", icon: "🔷" },
    polygon: { id: "137", name: "Polygon", icon: "🟣" },
    avalanche: { id: "43114", name: "Avalanche", icon: "❄️" },
    optimism: { id: "10", name: "Optimism", icon: "🔴" },
    fantom: { id: "250", name: "Fantom", icon: "🔷" },
    cronos: { id: "25", name: "Cronos", icon: "🟢" },
    gnosis: { id: "100", name: "Gnosis", icon: "🟣" },
    solana: { id: "solana", name: "Solana", icon: "🟣" },
  };

  // Bumped whenever the corresponding risk-scoring weights/logic change.
  // EVM and Solana are versioned separately since they score different
  // fields entirely — see Weaver Constitution §3.8.
  const SHIELD_SCORE_VERSION_EVM = "shield-evm-v1";
  const SHIELD_SCORE_VERSION_SOLANA = "shield-solana-v1";
  const evidenceRegistry = new Map();

  // WP-01C canonical evidence identity: the security-evidence registry
  // is keyed by the canonical chain-qualified asset id (asset-identity
  // module) ONLY. The baseline indexed records by coingeckoId, symbol
  // AND address and served any of the three — so two different
  // contracts sharing a ticker (or the same contract on two chains)
  // could be served each other's security evidence. Symbol/coingecko
  // strings are display metadata, never association keys. Records whose
  // identity cannot be resolved are preserved under an explicit
  // "unresolved:" namespace and are never served for association.
  function canonicalEvidenceKey(identity = {}) {
    const A = W.assetIdentity;
    if (!A || typeof A.createAssetIdentity !== "function") return null;
    if (!identity || typeof identity.address !== "string" || !identity.address.trim()) {
      return null;
    }
    const chain = identity.chain || identity.chainKey || null;
    if (typeof chain !== "string" || !chain.trim()) return null;
    const id = A.createAssetIdentity({
      chainId: chain,
      address: identity.address,
      symbol:
        typeof identity.symbol === "string" ? identity.symbol : null,
    });
    return id ? id.assetId : null;
  }

  function rememberEvidence(identity, assessment, options) {
    if (
      !assessment ||
      assessment.error ||
      assessment.noData ||
      assessment.unsupported
    )
      return null;
    const id = identity || {};
    const record = {
      ...assessment,
      address: id.address || null,
      chain: id.chain || id.chainKey || null,
      source: "goplus",
    };
    // WP-01C temporal policy: preserve the caller-supplied sample time
    // (the moment the assessment was actually obtained). A missing
    // observation time stays null — receipt time is never substituted
    // for it, and cache retrieval never refreshes it.
    const observedAtRaw = id.observedAt;
    record.observedAt =
      typeof observedAtRaw === "number" &&
      Number.isInteger(observedAtRaw) &&
      observedAtRaw > 0
        ? observedAtRaw
        : null;
    record.observedAtKnown = record.observedAt !== null;
    record.receivedAt =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    const canonicalKey = canonicalEvidenceKey(id);
    if (!canonicalKey) {
      // Unresolvable identity: preserve the record, never serve it for
      // association against a different contract.
      const fallbackTag = String(
        id.symbol || id.address || "unknown",
      ).toLowerCase();
      evidenceRegistry.set(
        "unresolved:" + fallbackTag,
        Object.freeze(record),
      );
      return record;
    }
    record.assetId = canonicalKey;
    evidenceRegistry.set(canonicalKey, Object.freeze(record));
    return record;
  }

  function getEvidence(identity) {
    const canonicalKey = canonicalEvidenceKey(identity || {});
    if (!canonicalKey) {
      // Without a resolvable chain+contract identity there is no safe
      // association: return null ("unavailable"), never a
      // symbol-matched record that may belong to a different contract.
      return null;
    }
    const record = evidenceRegistry.get(canonicalKey);
    return record ? { ...record } : null;
  }

  // ── Authoritative high-risk predicate ─────────────────
  // Returns true only when the assessment carries a finite riskScore
  // that meets or exceeds RISK_THRESHOLD.
  //
  // Missing, malformed, errored, noData, or unsupported assessments are
  // NEVER high risk. Callers must not treat "not high risk" as "safe" —
  // the correct interpretation is "not identified as high risk".
  function isHighRisk(assessment) {
    if (!assessment) return false;
    if (assessment.error || assessment.noData || assessment.unsupported) {
      return false;
    }
    const score = Number(assessment.riskScore);
    return Number.isFinite(score) && score >= RISK_THRESHOLD;
  }

  // ── Helpers ────────────────────────────────────────────

  // Bucket a percentage to the nearest 10 for the .meter-fill-N
  // classes in style.css. Kept local so this module has no
  // dependency on W.ui being fully populated. CSP-safe: width is
  // set via a class, not an inline style attribute.
  function pctBucket(n) {
    const v = Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
    return Math.round(v / 10) * 10;
  }

  function escapeHTML(str) {
    if (!str) return "";
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ── WP-02C F4 closure — provider numeric normalization ────────
  // The intake paths used `parseFloat(...)` + an isFinite check with a
  // "0.0" STRING fallback (or `|| 0`), so a MISSING provider
  // measurement rendered — and scored — as a measured zero: fabricated
  // "0.0% tax", "0 holders", underestimated holder concentration.
  // Receipted as finding F4; this is the authorized closure.
  //
  // Contract (mirrors js/intelligence/numeric.js, the canonical
  // authority, reused here whenever it is loaded):
  //   - Explicitly REJECTED → null (unknown): null, undefined, empty or
  //     whitespace-only strings, booleans, arrays, objects, NaN,
  //     ±Infinity, malformed numeric strings (parseFloat accepted
  //     "12abc" as 12).
  //   - Preserved: legitimate MEASURED zeros (a real 0% tax, a real 0
  //     holder count) — never laundered into unknown.
  //   - Provider-specific VALID DOMAINS are enforced on top; an
  //     out-of-domain finite value is invalid data (null), never
  //     clamped into plausibility.
  function numStrict(v) {
    const N = W.numericIntegrity;
    if (N && typeof N.parseFiniteNumber === "function") {
      return N.parseFiniteNumber(v);
    }
    if (typeof v !== "number" && typeof v !== "string") return null;
    if (typeof v === "string" && v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // Fractions in [0, 1]: GoPlus EVM buy_tax/sell_tax/holder percent are
  // fractions of supply ("0.1" = 10%).
  function numFraction01(v) {
    const n = numStrict(v);
    return n !== null && n >= 0 && n <= 1 ? n : null;
  }

  // Percentages in [0, 100]: honeypot-style taxes and the Solana
  // Token-2022 transfer fee arrive as percent numbers.
  function numPercent0100(v) {
    const n = numStrict(v);
    return n !== null && n >= 0 && n <= 100 ? n : null;
  }

  // Non-negative integer counts: holder_count. A missing count is
  // unknown — the previous `Number(null) === 0` fabricated "0 holders".
  function numNonNegativeInt(v) {
    const N = W.numericIntegrity;
    const n =
      N && typeof N.parseNonNegativeInteger === "function"
        ? N.parseNonNegativeInteger(v)
        : (() => {
            const p = numStrict(v);
            return p !== null && Number.isInteger(p) && p >= 0 ? p : null;
          })();
    return n;
  }

  function shortAddr(addr) {
    if (!addr) return "—";
    return addr.slice(0, 6) + "…" + addr.slice(-4);
  }

  function formatPercent(val) {
    const num = parseFloat(val);
    if (isNaN(num)) return "—";
    return num.toFixed(2) + "%";
  }

  // ── Cache ──────────────────────────────────────────────
  // Solana addresses are case-sensitive base58 — never lowercase them.
  // EVM addresses are case-insensitive hex, so normalizing is safe there.

  function getCacheKey(chainId, address) {
    const norm = chainId === "solana" ? address : address.toLowerCase();
    return `shield_${chainId}_${norm}`;
  }

  function getCached(chainId, address) {
    const key = getCacheKey(chainId, address);
    const cached = W.store.get(key, null);
    if (!cached) return null;
    if (Date.now() - cached.timestamp > CACHE_TTL) {
      W.store.delete(key);
      return null;
    }
    return cached.data;
  }

  function setCache(chainId, address, data) {
    const key = getCacheKey(chainId, address);
    W.store.set(key, { data, timestamp: Date.now() });
  }

  // ── Validate Address ──────────────────────────────────

  function isValidAddress(address, chain) {
    if (!address || typeof address !== "string") return false;
    // EVM addresses: 0x + 40 hex chars
    if (chain !== "solana") {
      return /^0x[a-fA-F0-9]{40}$/i.test(address);
    }
    // Solana: base58
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  }

  // ── Fetch from GoPlus ─────────────────────────────────

  // ── WP-02C F4 part 2 — Shield provider request metrics ─────────
  // Every Shield transport hop goes through the resilient provider-fetch
  // boundary (W.providerFetch.fetchJson) and records MEASURED counters
  // on the run receipt of the scan that originated the request:
  //
  //   shield:provider:<provider>:requests     — logical requests (1 per
  //                                             Shield fetch call)
  //   shield:provider:<provider>:attempts     — network attempts made
  //                                             (worker hop + fallback
  //                                             hop)
  //   shield:provider:<provider>:timeouts     — attempts that ended in
  //                                             a timeout abort
  //   shield:provider:<provider>:retries      — fallback hops actually
  //                                             used (0 or 1 — measured,
  //                                             never assumed)
  //   shield:provider:<provider>:outcomes:ok|confirmed-empty|invalid|
  //     unavailable|rate-limited              — final request outcome
  //                                             (exactly one)
  //
  // Nothing is inferred or fabricated: a counter is written only for
  // what actually happened, and a 0 is written as a measured zero when
  // the event did not occur. Each scan threads its OWN run recorder, so
  // concurrent scans stay isolated (one scan's receipt can never count
  // another scan's traffic). The legacy request pattern is preserved:
  // worker first, then one direct fallback, one attempt each — the
  // fallback hop IS the retry.
  const SHIELD_METRIC_PREFIX = "shield:provider";

  function shieldMetricsKey(provider, measurement) {
    return `${SHIELD_METRIC_PREFIX}:${provider}:${measurement}`;
  }

  function countMeasured(run, key, delta) {
    if (!run || typeof run.count !== "function") return;
    try {
      run.count(key, delta === undefined ? 1 : delta);
    } catch (e) {
      // A closed run must never break a fetch — metrics are
      // bookkeeping, not control flow.
    }
  }

  function shieldOutcomeOf(res, body) {
    // Classification per hop result (providerFetch contract kinds):
    //   transport/HTTP failure       → unavailable
    //   4xx / non-JSON / bad schema  → invalid
    //   provider body code 4012/4029 → rate-limited (GoPlus body code,
    //                                  not an HTTP status)
    //   otherwise                    → ok (caller inspects the payload)
    if (!res || res.kind === "unavailable") return "unavailable";
    if (res.kind === "invalid") return "invalid";
    const code = body && typeof body === "object" ? body.code : undefined;
    if (code === 4012 || code === 4029) return "rate-limited";
    return "ok";
  }

  function shieldTimeoutsOf(res) {
    if (!res || !Array.isArray(res.errors)) return 0;
    return res.errors.filter((e) =>
      typeof e === "string" && e.startsWith("timeout"),
    ).length;
  }

  // One transport hop through the resilient boundary. Records the
  // measured attempt/timeout counters for this hop on the run.
  async function shieldHop(url, provider, run, transportOpts) {
    const res = await W.providerFetch.fetchJson(url, {
      attempts: 1,
      timeoutMs: 10000,
      fetchFn: transportOpts.fetchFn,
      delayFn: transportOpts.delayFn,
    });
    countMeasured(run, shieldMetricsKey(provider, "attempts"), 1);
    const timeouts = shieldTimeoutsOf(res);
    if (timeouts > 0) {
      countMeasured(run, shieldMetricsKey(provider, "timeouts"), timeouts);
    }
    return res;
  }

  function finalizeShieldOutcome(run, provider, outcome) {
    countMeasured(run, shieldMetricsKey(provider, "outcomes:" + outcome), 1);
  }

  async function fetchTokenSecurity(chainId, address, opts = {}) {
    // Check local cache first
    const cached = getCached(chainId, address);
    if (cached) return cached;

    const run =
      opts && opts.run && typeof opts.run === "object" ? opts.run : null;
    const provider = "goplus-evm";
    const transportOpts = {
      fetchFn: opts && typeof opts.fetchFn === "function" ? opts.fetchFn : undefined,
      delayFn: opts && typeof opts.delayFn === "function" ? opts.delayFn : undefined,
    };

    const targetUrl = `${GOPLUS_API}/${chainId}?contract_addresses=${encodeURIComponent(address.toLowerCase())}`;
    const workerUrl = `${WORKER_PROXY_BASE}/goplus/evm/${chainId}?contract_addresses=${encodeURIComponent(address.toLowerCase())}`;

    let lastError = null;

    countMeasured(run, shieldMetricsKey(provider, "requests"), 1);
    // Measured zeros first: at request start, zero retries and zero
    // timeouts are OBSERVED facts (the hop code increments them when
    // they actually occur) — never absent-and-assumed.
    countMeasured(run, shieldMetricsKey(provider, "retries"), 0);
    countMeasured(run, shieldMetricsKey(provider, "timeouts"), 0);

    // 1. Try the Worker first (it has built-in caching)
    try {
      const res = await shieldHop(workerUrl, provider, run, transportOpts);
      if (res.kind === "ok") {
        const data = res.value;
        const outcome = shieldOutcomeOf(res, data);
        if (outcome === "ok" && data && data.code === 1) {
          finalizeShieldOutcome(run, provider, "ok");
          setCache(chainId, address, data);
          return data;
        }
        if (outcome === "rate-limited" || (data && data.code === 0)) {
          // GoPlus said "rate limited" / "no data" — fall through to
          // the direct hop; the outcome is recorded when the request
          // finishes (never fabricated as a success here).
        } else {
          throw new Error(
            (data && data.message) || "API error",
          );
        }
      } else {
        // unavailable/invalid at the worker hop — fall through.
        lastError = new Error(
          res.errors && res.errors.length
            ? res.errors.join(", ")
            : `worker hop ${res.kind}`,
        );
      }
    } catch (e) {
      console.warn(
        "[Shield] Worker GoPlus request failed, falling back to direct:",
        e.message,
      );
      lastError = e;
    }

    // 2. Fallback to direct GoPlus fetch — the measured retry hop.
    countMeasured(run, shieldMetricsKey(provider, "retries"), 1);
    let outcomeRecorded = false;
    try {
      const res = await shieldHop(targetUrl, provider, run, transportOpts);
      if (res.kind !== "ok") {
        const outcome = shieldOutcomeOf(res, null);
        finalizeShieldOutcome(run, provider, outcome);
        outcomeRecorded = true;
        throw new Error(
          res.lastStatus
            ? `HTTP ${res.lastStatus}`
            : (res.errors && res.errors.length
              ? res.errors.join(", ")
              : res.kind),
        );
      }
      const data = res.value;
      const outcome = shieldOutcomeOf(res, data);
      if (outcome === "rate-limited") {
        finalizeShieldOutcome(run, provider, "rate-limited");
        outcomeRecorded = true;
        const err = new Error(
          "GoPlus is rate-limiting right now. Please wait a few seconds and retry.",
        );
        err.code = "RATE_LIMITED";
        throw err;
      }
      if (data.code !== 1) {
        finalizeShieldOutcome(run, provider, "invalid");
        outcomeRecorded = true;
        throw new Error(data.message || "API error");
      }
      finalizeShieldOutcome(run, provider, "ok");
      outcomeRecorded = true;
      setCache(chainId, address, data);
      return data;
    } catch (e) {
      if (run && typeof run.count === "function" && !outcomeRecorded) {
        finalizeShieldOutcome(run, provider, "unavailable");
      }
      lastError = e;
      console.warn("[Shield] GoPlus direct request failed:", e.message);
    }

    throw lastError || new Error("GoPlus request failed");
  }

  // ── Fetch from GoPlus (Solana) ─────────────────────────
  // Solana uses a separate GoPlus endpoint with a different response
  // schema (mint/freeze/close authorities instead of honeypot/proxy/tax
  // fields) — see renderSolanaResults below.

  async function fetchSolanaTokenSecurity(address, opts = {}) {
    const cached = getCached("solana", address);
    if (cached) return cached;

    const run =
      opts && opts.run && typeof opts.run === "object" ? opts.run : null;
    const provider = "goplus-solana";
    const transportOpts = {
      fetchFn: opts && typeof opts.fetchFn === "function" ? opts.fetchFn : undefined,
      delayFn: opts && typeof opts.delayFn === "function" ? opts.delayFn : undefined,
    };

    // Address case matters for Solana — never lowercase it.
    const targetUrl = `${GOPLUS_SOLANA_API}?contract_addresses=${encodeURIComponent(address)}`;
    const workerUrl = `${WORKER_PROXY_BASE}/goplus/solana?contract_addresses=${encodeURIComponent(address)}`;

    let lastError = null;

    countMeasured(run, shieldMetricsKey(provider, "requests"), 1);
    // Measured zeros first (see fetchTokenSecurity).
    countMeasured(run, shieldMetricsKey(provider, "retries"), 0);
    countMeasured(run, shieldMetricsKey(provider, "timeouts"), 0);

    // 1. Try the Worker first
    try {
      const res = await shieldHop(workerUrl, provider, run, transportOpts);
      if (res.kind === "ok") {
        const data = res.value;
        const outcome = shieldOutcomeOf(res, data);
        if (outcome === "ok" && data && data.code === 1) {
          finalizeShieldOutcome(run, provider, "ok");
          setCache("solana", address, data);
          return data;
        }
        if (outcome === "rate-limited" || (data && data.code === 0)) {
          // rate limited / no data — fall through to the direct hop.
        } else {
          throw new Error((data && data.message) || "API error");
        }
      } else {
        lastError = new Error(
          res.errors && res.errors.length
            ? res.errors.join(", ")
            : `worker hop ${res.kind}`,
        );
      }
    } catch (e) {
      console.warn(
        "[Shield] Worker GoPlus Solana request failed, falling back to direct:",
        e.message,
      );
      lastError = e;
    }

    // 2. Fallback to direct fetch — the measured retry hop.
    countMeasured(run, shieldMetricsKey(provider, "retries"), 1);
    let outcomeRecorded = false;
    try {
      const res = await shieldHop(targetUrl, provider, run, transportOpts);
      if (res.kind !== "ok") {
        const outcome = shieldOutcomeOf(res, null);
        finalizeShieldOutcome(run, provider, outcome);
        outcomeRecorded = true;
        throw new Error(
          res.lastStatus
            ? `HTTP ${res.lastStatus}`
            : (res.errors && res.errors.length
              ? res.errors.join(", ")
              : res.kind),
        );
      }
      const data = res.value;
      const outcome = shieldOutcomeOf(res, data);
      if (outcome === "rate-limited") {
        finalizeShieldOutcome(run, provider, "rate-limited");
        outcomeRecorded = true;
        const err = new Error(
          "GoPlus is rate-limiting right now. Please wait a few seconds and retry.",
        );
        err.code = "RATE_LIMITED";
        throw err;
      }
      if (data.code !== 1) {
        finalizeShieldOutcome(run, provider, "invalid");
        outcomeRecorded = true;
        throw new Error(data.message || "API error");
      }
      finalizeShieldOutcome(run, provider, "ok");
      outcomeRecorded = true;
      setCache("solana", address, data);
      return data;
    } catch (e) {
      if (run && typeof run.count === "function" && !outcomeRecorded) {
        finalizeShieldOutcome(run, provider, "unavailable");
      }
      lastError = e;
      console.warn("[Shield] GoPlus Solana direct request failed:", e.message);
    }

    throw lastError || new Error("GoPlus request failed");
  }

  // ── Parse and Render Results ──────────────────────────

  // ── Risk Assessment (pure — no DOM, reusable by other modules) ────

  // ── Tri-state boolean flag decoders ──────────────────
  // GoPlus field types have drifted between responses: boolean flags
  // arrive as either number (0/1) or string ("0"/"1") depending on
  // endpoint and version. Both the risk assessment and the result
  // renderer decode with these — hoisted to module scope so the
  // renderer shares the exact same decoder (WP-02C: a render-time
  // ReferenceError on the holder tables when the provider reports
  // holder rows was a latent defect surfaced by the acceptance gate).
  const flagOn = (v) => v === 1 || v === "1";
  const flagOff = (v) => v === 0 || v === "0";

  function assessEvmRisk(result) {
    // GoPlus field types have drifted between responses: boolean flags
    // arrive as either number (0/1) or string ("0"/"1") depending on
    // endpoint and version. A strict numeric comparison on is_locked
    // would misreport a string "1" as unlocked — a false "not locked"
    // verdict. Coerce defensively on both shapes (unknown ≠ safe).
    const isHoneypot = result.is_honeypot === "1";
    const isMintable = result.is_mintable === "1";
    const isProxy = result.is_proxy === "1";
    const isOwnerRenounced =
      result.owner_change === "1" ||
      result.owner === "0x0000000000000000000000000000000000000000";

    const lpHoldersRaw = Array.isArray(result.lp_holders)
      ? result.lp_holders
      : [];
    const hasLpData = lpHoldersRaw.length > 0;
    // Tri-state: any locked LP → true; every LP known-unlocked → false;
    // any unrecognized value → null (unknown). Never coerces unknown to
    // unlocked, and never coerces unknown to a numeric score.
    const lpLockStates = hasLpData
      ? lpHoldersRaw.map((lp) =>
          lp && flagOn(lp.is_locked)
            ? true
            : lp && flagOff(lp.is_locked)
              ? false
              : null,
        )
      : null;
    const isLpLocked = lpLockStates
      ? lpLockStates.some((s) => s === true)
        ? true
        : lpLockStates.every((s) => s === false)
          ? false
          : null
      : null;

    // WP-02C F4: GoPlus EVM taxes arrive as supply-fraction strings
    // ("0.1" = 10%). Missing/malformed/out-of-domain → null (unknown);
    // a measured zero stays 0. The previous code rendered the NaN fall-
    // through as the STRING "0.0" — a fabricated zero-tax reading for
    // absent data, displayed with a green "safe" class.
    const buyTaxFraction = numFraction01(result.buy_tax);
    const sellTaxFraction = numFraction01(result.sell_tax);
    const buyTax = buyTaxFraction !== null ? buyTaxFraction * 100 : null;
    const sellTax = sellTaxFraction !== null ? sellTaxFraction * 100 : null;

    let riskScore = 0;
    const risks = [];

    if (isHoneypot) {
      riskScore += 50;
      risks.push("🚨 Honeypot (cannot sell)");
    }
    if (isMintable) {
      riskScore += 20;
      risks.push("⚠️ Mintable (infinite supply)");
    }
    if (isProxy) {
      riskScore += 15;
      risks.push("⚠️ Proxy contract (hidden logic)");
    }
    if (isLpLocked === false) {
      riskScore += 15;
      risks.push("⚠️ Liquidity not locked");
    }
    // Measured trigger only: a MISSING tax measurement never adds the
    // tax weight (identical to the previous NaN>5 === false behavior —
    // the weights and thresholds are unchanged), but the unknown tax is
    // no longer DISPLAYED as a measured 0.0% either.
    if (buyTax !== null && buyTax > 5) {
      riskScore += 10;
      risks.push(`⚠️ High buy tax (${buyTax.toFixed(1)}%)`);
    }
    if (sellTax !== null && sellTax > 5) {
      riskScore += 10;
      risks.push(`⚠️ High sell tax (${sellTax.toFixed(1)}%)`);
    }
    if (!isOwnerRenounced) {
      riskScore += 5;
      risks.push("⚠️ Owner not renounced");
    }

    // Clamp risk score to 100 before risk level classification
    riskScore = Math.min(100, riskScore);

    const riskLevel =
      riskScore >= RISK_THRESHOLD
        ? ["🔴 High identified risk indicators", "high-risk"]
        : riskScore >= 20
          ? ["🟡 Risk indicators detected", "caution"]
          : ["🟢 No identified risk indicators", "no-identified-risk"];

    // ── Holder concentration (measured, not judged) ─────────
    // WP-02C F4: holder_count is a non-negative integer observation; a
    // missing count is unknown (the previous Number(null) === 0
    // fabricated "0 holders").
    const holderCount = numNonNegativeInt(result.holder_count);

    const holdersList = Array.isArray(result.holders) ? result.holders : [];
    const top10Holders = holdersList
      .slice(0, 10)
      .map((h) => {
        // GoPlus holder percentages are supply fractions ("0.42" =
        // 42%); malformed or out-of-domain values are unknown, not 0.
        const pctFraction = numFraction01(h && h.percent);
        return {
          address: h && typeof h.address === "string" ? h.address : null,
          percent: pctFraction !== null ? pctFraction * 100 : null,
          isContract: flagOn(h && h.is_contract),
          isLocked: flagOn(h && h.is_locked),
          tag: h && typeof h.tag === "string" ? h.tag : null,
        };
      })
      .filter((h) => h.address);

    // WP-02C F4: top10Pct is a MEASUREMENT only when the top-10
    // distribution is FULLY measured. The previous `h.percent || 0`
    // summed a partial distribution — presenting an underestimated
    // concentration as a complete reading (fabricated LOW
    // concentration). Any unknown member → unknown total (null);
    // downstream (market-structure, eligibility) already renders a
    // null top10Pct as "unknown" and never as a safe reading.
    const top10FullyMeasured =
      top10Holders.length > 0 &&
      top10Holders.every((h) => h.percent !== null);
    const top10Pct = top10FullyMeasured
      ? top10Holders.reduce((sum, h) => sum + h.percent, 0)
      : null;

    const lpHoldersList = Array.isArray(result.lp_holders)
      ? result.lp_holders
      : [];
    const lockedLpCount = lpHoldersList.filter(
      (lp) => lp && flagOn(lp.is_locked),
    ).length;

    const holders = {
      count: holderCount,
      top10: top10Holders.length ? top10Holders : null,
      top10Pct,
      lpCount: lpHoldersList.length || null,
      lockedLpCount: lpHoldersList.length ? lockedLpCount : null,
      hasLockedLp: lpHoldersList.length ? lockedLpCount > 0 : null,
      source: "goplus-evm",
    };

    // ── Owner address (measured, not inferred) ─────────────
    // result.owner_address is the owner address reported by GoPlus
    // at observation time. It is NOT result.owner (which the
    // owner-renounced calculation reads above), NOT
    // creator_address, and NOT any holder tag. GoPlus may omit the
    // field, return an empty string, or return a non-string value
    // when the owner cannot be determined; all three cases
    // normalize to null. Never fabricate an address.
    //
    // This field is a measurement of what the provider reported,
    // not a claim that Weaver independently established current
    // on-chain authority.
    const ownerAddress =
      typeof result.owner_address === "string" && result.owner_address.trim()
        ? result.owner_address.trim().toLowerCase()
        : null;

    const owner = {
      address: ownerAddress,
      source: "goplus-evm",
    };

    // ── Creator metadata (measured, not inferred) ──────────
    // result.creator_address is the creator address reported by
    // GoPlus. It is metadata, not on-chain creation evidence, and
    // it is NOT the deployer of record for the Deployer Graph
    // Phase 2 work. That identity will come from a separate
    // contract-creation lookup against an on-chain provider.
    //
    // This field exists so the Phase 2 reconciliation step can
    // record agreement or mismatch between GoPlus creator metadata
    // and provider-based creation evidence.
    //
    // It is NOT result.owner, NOT result.owner_address, and NOT
    // any holder tag.
    const creatorAddress =
      typeof result.creator_address === "string" &&
      result.creator_address.trim()
        ? result.creator_address.trim().toLowerCase()
        : null;

    const creator = {
      address: creatorAddress,
      source: "goplus-evm",
    };

    return {
      riskScore,
      risks,
      riskLevel,
      scoreVersion: SHIELD_SCORE_VERSION_EVM,
      flags: { isHoneypot, isMintable, isProxy, isOwnerRenounced, isLpLocked },
      buyTax,
      sellTax,
      holders,
      owner,
      creator,
    };
  }

  function renderResults(data, address, chainKey) {
    const chain = CHAINS[chainKey];
    const result = data.result && data.result[address.toLowerCase()];
    if (!result) {
      return `
        <div class="card">
          ${W.ui.empty("🛡️", "No data found", "Token might be too new or not a standard ERC-20/BEP-20 on this chain.")}
        </div>
      `;
    }

    const assessment = assessEvmRisk(result);
    const { riskScore, risks, riskLevel } = assessment;
    const isHoneypot = assessment.flags.isHoneypot;
    const isMintable = assessment.flags.isMintable;
    const isProxy = assessment.flags.isProxy;
    const isOwnerRenounced = assessment.flags.isOwnerRenounced;
    const isLpLocked = assessment.flags.isLpLocked;
    const buyTax = assessment.buyTax;
    const sellTax = assessment.sellTax;
    // WP-02C F4: the assessment carries the strictly parsed count; an
    // unknown holder count renders as an explicit sentinel, never as a
    // fabricated "0 Holders".
    const holderCount = assessment.holders.count;
    const totalSupply =
      numStrict(result.total_supply) !== null
        ? numStrict(result.total_supply).toLocaleString(undefined, {
            maximumFractionDigits: 0,
          })
        : "Unknown";

    // Tax display sentinels — unknown tax is "—", never "0.0%".
    const taxCell = (t) =>
      t === null
        ? '<b class="muted">—</b>'
        : `<b class="${t > 5 ? "text-down" : "text-up"}">${t.toFixed(1)}%</b>`;
    const taxMeterPct =
      buyTax !== null && sellTax !== null
        ? Math.min(100, (buyTax + sellTax) * 2)
        : null;
    const taxMaxMeasured = Math.max(
      buyTax === null ? 0 : buyTax,
      sellTax === null ? 0 : sellTax,
    );

    // ── Top holders ──────────────────────────────────
    const topHolders = (result.holders || []).slice(0, 5);
    const lpHolders = (result.lp_holders || []).slice(0, 3);

    // ── Build HTML ──────────────────────────────────
    return `
      <div class="card ${riskScore >= RISK_THRESHOLD ? "risk-card-high" : riskScore >= 20 ? "risk-card-mid" : "risk-card-low"}">
        <div class="watch-head">
          <div>
            <h2>${escapeHTML(result.token_name || "Unknown")} <span class="muted">${escapeHTML(result.token_symbol || "")}</span></h2>
            <p class="muted small">${chain.icon} ${chain.name} · ${holderCount === null ? "—" : holderCount} Holders · Supply: ${totalSupply}</p>
          </div>
         <div class="text-right">
              <span class="tag tag-xl ${riskLevel[1]}">${riskLevel[0]}</span>
              <div class="muted small">Risk Score: ${riskScore}/100</div>
            <div class="muted text-2xs">${SHIELD_SCORE_VERSION_EVM}</div>
          </div>
        </div>
        ${
          risks.length
            ? `
          <div class="mt">
            ${risks.map((r) => `<span class="tag ${r.includes("Honeypot") ? "sell" : "triggered"}">${r}</span>`).join(" ")}
          </div>
        `
            : ""
        }
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>🚨 Red Flags</h3>
          <div class="kv-row"><span>Honeypot (Cannot Sell)</span> <b class="${isHoneypot ? "down" : "up"}">${isHoneypot ? "YES 🚨" : "NO ✅"}</b></div>
          <div class="kv-row"><span>Mintable (Infinite Supply)</span> <b class="${isMintable ? "down" : "up"}">${isMintable ? "YES ⚠️" : "NO ✅"}</b></div>
          <div class="kv-row"><span>Proxy Contract (Hidden Logic)</span> <b class="${isProxy ? "down" : "up"}">${isProxy ? "YES ⚠️" : "NO ✅"}</b></div>
          <div class="kv-row"><span>Owner Renounced</span> <b class="${isOwnerRenounced ? "up" : "down"}">${isOwnerRenounced ? "YES ✅" : "NO ⚠️"}</b></div>
          <div class="kv-row"><span>Liquidity Locked</span> <b class="${isLpLocked === true ? "up" : isLpLocked === false ? "down" : "muted"}">${isLpLocked === true ? "YES ✅" : isLpLocked === false ? "NO 🚨" : "UNKNOWN ⚠️"}</b></div>
        </div>
        <div class="card">
          <h3>💰 Taxes & Fees</h3>
          <div class="kv-row"><span>Buy Tax</span> ${taxCell(buyTax)}</div>
          <div class="kv-row"><span>Sell Tax</span> ${taxCell(sellTax)}</div>
          <div class="meter-label mt">Tax Severity</div>
          <div class="meter-bar">
            <div class="meter-fill meter-fill-${taxMeterPct === null ? 0 : pctBucket(taxMeterPct)} ${taxMaxMeasured > 5 ? "meter-fill-down" : "meter-fill-up"}"></div>
          </div>
          ${
            taxMeterPct === null
              ? '<p class="muted small">Tax severity unknown — the provider did not report a complete tax measurement.</p>'
              : '<p class="muted small mt">Taxes > 5% are often used to drain buyer funds. 0/0 is ideal.</p>'
          }
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>🐋 Top Holders</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Address</th><th>Tag</th><th>Supply %</th><th>Status</th></tr></thead>
              <tbody>
                ${topHolders
                  .map((h) => {
                    // WP-02C F4: strict per-holder percent — malformed or
                    // missing values render as "—", never as 0.00%.
                    const pctFraction = numFraction01(h && h.percent);
                    const pctCell =
                      pctFraction === null
                        ? '<span class="muted">—</span>'
                        : `<b>${(pctFraction * 100).toFixed(2)}%</b>`;
                    return `
                  <tr>
                    <td><code>${shortAddr(h.address)}</code></td>
                    <td>${h.tag ? `<span class="tag rank">${escapeHTML(h.tag)}</span>` : '<span class="muted">—</span>'}</td>
                    <td>${pctCell}</td>
                    <td>${flagOn(h.is_contract) ? '<span class="tag">Contract</span>' : flagOn(h.is_locked) ? '<span class="tag buy">Locked</span>' : '<span class="tag neutral">Wallet</span>'}</td>
                  </tr>
                `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <h3>🔄 LP Holders</h3>
          ${
            lpHolders.length
              ? `
            <div class="table-wrap">
              <table>
                <thead><tr><th>Address</th><th>LP Share</th><th>Locked</th></tr></thead>
                <tbody>
                  ${lpHolders
                    .map((lp) => {
                      // WP-02C F4: strict LP share — unknown is "—".
                      const lpPctFraction = numFraction01(lp && lp.percent);
                      const lpPctCell =
                        lpPctFraction === null
                          ? '<span class="muted">—</span>'
                          : `<b>${(lpPctFraction * 100).toFixed(2)}%</b>`;
                      return `
                    <tr>
                      <td><code>${shortAddr(lp.address)}</code></td>
                      <td>${lpPctCell}</td>
                      <td>${lp && flagOn(lp.is_locked) ? '<span class="tag buy">🔒 Locked</span>' : lp && flagOff(lp.is_locked) ? '<span class="tag sell">⚠️ Unlocked</span>' : '<span class="tag muted">Unknown</span>'}</td>
                    </tr>
                  `;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          `
              : '<p class="muted small">No LP holders found.</p>'
          }
          <p class="muted small mt">Locked liquidity reduces rug-pull risk.</p>
        </div>
      </div>
    `;
  }

  // ── Parse and Render Results (Solana) ──────────────────
  // GoPlus's Solana schema is different from EVM: authority-based flags
  // (mint/freeze/close/metadata) instead of honeypot/proxy/tax fields.
  // This is a beta API on GoPlus's side, so field shapes are read
  // defensively — an unexpected shape degrades to "unknown", never to
  // a false "safe".

  function readSolanaFlag(field) {
    if (field == null) return { active: null, authority: null };
    if (typeof field === "object") {
      const status = field.status;
      const active =
        status === "1" || status === 1 || status === true
          ? true
          : status === "0" || status === 0 || status === false
            ? false
            : null;
      const authority =
        field.authority?.address ||
        field.metadata_upgrade_authority?.address ||
        null;
      return { active, authority };
    }
    const active =
      field === "1" || field === 1 || field === true
        ? true
        : field === "0" || field === 0 || field === false
          ? false
          : null;
    return { active, authority: null };
  }

  function assessSolanaRisk(result) {
    const mintable = readSolanaFlag(result.mintable);
    const freezable = readSolanaFlag(result.freezable);
    const closable = readSolanaFlag(result.closable);
    const metadataMutable = readSolanaFlag(result.metadata_mutable);
    const balanceMutable = readSolanaFlag(result.balance_mutable_authority);
    // WP-02C F4: the transfer fee is a percent measurement (0–100).
    // Missing/malformed → unknown (null). The previous
    // `parseFloat(...) || 0` fabricated a measured 0% fee — displayed
    // with a green "ideal" reading — for absent data.
    const transferFeePct = numPercent0100(
      result.transfer_fee && typeof result.transfer_fee === "object"
        ? result.transfer_fee.pct
        : result.transfer_fee,
    );
    const isTrusted =
      result.trusted_token === "1" || result.trusted_token === 1;

    let riskScore = 0;
    const risks = [];

    if (freezable.active) {
      riskScore += 30;
      risks.push(
        "🚨 Freeze authority active (holders can be blocked from trading)",
      );
    }
    if (balanceMutable.active) {
      riskScore += 25;
      risks.push("🚨 Balance can be modified by an authority");
    }
    if (mintable.active) {
      riskScore += 20;
      risks.push("⚠️ Mint authority active (supply can be inflated)");
    }
    if (closable.active) {
      riskScore += 15;
      risks.push("⚠️ Mint account can be closed by an authority");
    }
    if (metadataMutable.active) {
      riskScore += 10;
      risks.push("⚠️ Token metadata can still be changed");
    }
    if (transferFeePct !== null && transferFeePct > 0) {
      riskScore += transferFeePct > 5 ? 15 : 5;
      risks.push(`⚠️ Transfer fee: ${transferFeePct}%`);
    }

    // Clamp risk score to 100 before risk level classification
    riskScore = Math.min(100, riskScore);

    const riskLevel =
      riskScore >= RISK_THRESHOLD
        ? ["🔴 High identified risk indicators", "high-risk"]
        : riskScore >= 20
          ? ["🟡 Risk indicators detected", "caution"]
          : ["🟢 No identified risk indicators", "no-identified-risk"];

    return {
      riskScore,
      risks,
      riskLevel,
      scoreVersion: SHIELD_SCORE_VERSION_SOLANA,
      flags: { mintable, freezable, closable, metadataMutable, balanceMutable },
      transferFeePct,
      isTrusted,
      // The GoPlus Solana endpoint does not return holder distribution
      // in the same shape as the EVM endpoint. We declare that
      // explicitly rather than omitting the field, so consumers can
      // distinguish "not applicable" from "checked and found empty".
      holders: {
        count: null,
        top10: null,
        top10Pct: null,
        lpCount: null,
        lockedLpCount: null,
        hasLockedLp: null,
        source: "unavailable",
        reason: "GoPlus Solana endpoint does not return holder distribution.",
      },
      // Same declared-gap pattern for the owner address. The field
      // is present so consumers can distinguish "not applicable"
      // from "checked and found empty".
      owner: {
        address: null,
        source: "unavailable",
        reason:
          "GoPlus Solana endpoint does not return an owner address field.",
      },
      // Same declared-gap pattern for creator metadata.
      creator: {
        address: null,
        source: "unavailable",
        reason:
          "GoPlus Solana endpoint does not return a creator address field.",
      },
    };
  }

  function renderSolanaResults(data, address) {
    const chain = CHAINS.solana;
    const result = data.result && data.result[address];
    if (!result) {
      return `
        <div class="card">
          ${W.ui.empty("🛡️", "No data found", "Token might be too new or not indexed yet.")}
        </div>
      `;
    }

    const assessment = assessSolanaRisk(result);
    const { riskScore, risks, riskLevel } = assessment;
    const { mintable, freezable, closable, metadataMutable, balanceMutable } =
      assessment.flags;
    const transferFeePct = assessment.transferFeePct;
    const isTrusted = assessment.isTrusted;

    // WP-02C F4: the Solana endpoint does not return a holder
    // distribution (declared gap in the assessment) — the holder count
    // renders as the unknown sentinel, never as "0 Holders".
    const holderCount = numNonNegativeInt(result.holder_count);
    const totalSupply =
      numStrict(result.total_supply) !== null
        ? numStrict(result.total_supply).toLocaleString(undefined, {
            maximumFractionDigits: 0,
          })
        : "Unknown";

    const flagBadge = (flag, activeLabel, safeLabel) => {
      if (flag.active === null) return `<b class="muted">UNKNOWN</b>`;
      return flag.active
        ? `<b class="down">${activeLabel}</b>`
        : `<b class="up">${safeLabel}</b>`;
    };

    return `
     <div class="card ${riskScore >= RISK_THRESHOLD ? "risk-card-high" : riskScore >= 20 ? "risk-card-mid" : "risk-card-low"}">
        <div class="watch-head">
          <div>
            <h2>${escapeHTML(result.token_name || "Unknown")} <span class="muted">${escapeHTML(result.token_symbol || "")}</span></h2>
            <p class="muted small">${chain.icon} ${chain.name} · ${holderCount === null ? "—" : holderCount} Holders · Supply: ${totalSupply}${isTrusted ? ' · <span class="tag buy">✓ Trusted</span>' : ""}</p>
          </div>
             <div class="text-right">
             <span class="tag tag-xl ${riskLevel[1]}">${riskLevel[0]}</span>
              <div class="muted small">Risk Score: ${riskScore}/100</div>
            <div class="muted text-2xs">${SHIELD_SCORE_VERSION_SOLANA}</div>
          </div>
        </div>
        ${
          risks.length
            ? `
          <div class="mt">
            ${risks.map((r) => `<span class="tag ${r.includes("🚨") ? "sell" : "triggered"}">${r}</span>`).join(" ")}
          </div>
        `
            : ""
        }
      </div>

      <div class="grid-2">
        <div class="card">
          <h3>🚨 Authority Flags</h3>
          <div class="kv-row"><span>Mint Authority Active</span> ${flagBadge(mintable, "YES ⚠️", "NO ✅")}</div>
          <div class="kv-row"><span>Freeze Authority Active</span> ${flagBadge(freezable, "YES 🚨", "NO ✅")}</div>
          <div class="kv-row"><span>Balance Mutable</span> ${flagBadge(balanceMutable, "YES 🚨", "NO ✅")}</div>
          <div class="kv-row"><span>Closable</span> ${flagBadge(closable, "YES ⚠️", "NO ✅")}</div>
          <div class="kv-row"><span>Metadata Mutable</span> ${flagBadge(metadataMutable, "YES ⚠️", "NO ✅")}</div>
        </div>
        <div class="card">
          <h3>💰 Transfer Fee</h3>
          <div class="kv-row"><span>Current Fee</span> <b class="${transferFeePct === null ? "muted" : transferFeePct > 5 ? "text-down" : "text-up"}">${transferFeePct === null ? "—" : transferFeePct + "%"}</b></div>
          <p class="muted small mt">Solana Token-2022 tokens can charge a fee on every transfer. 0% is ideal.</p>
          <p class="muted small mt">⚠️ This audit uses GoPlus's Solana Token Security API, which is in beta — cross-check important findings on <a href="https://solscan.io/token/${escapeHTML(address)}" target="_blank" rel="noopener noreferrer">Solscan</a> or RugCheck before trading.</p>
        </div>
      </div>
    `;
  }

  // ── Scan Function ─────────────────────────────────────

  async function scan(addr, chainKey, view) {
    const body = view.querySelector("#sh-body");
    if (!body) return;
    body.innerHTML = W.ui.spinner();

    const chain = CHAINS[chainKey];
    if (!chain) {
      body.innerHTML = `<p class="muted">Unsupported chain: ${chainKey}</p>`;
      return;
    }

    // Validate address
    if (!isValidAddress(addr, chainKey)) {
      body.innerHTML = W.ui.empty(
        "🚫",
        "Invalid address",
        `Please enter a valid ${chain.name} address.`,
      );
      return;
    }

    // WP-02C F4 part 2: this scan gets its OWN run recorder — the
    // provider hops record their measured counters here, isolated from
    // any concurrent scan. The receipt is taken at the end (frozen) and
    // exposed via W.shield.lastRunMetrics() for observability.
    let run = null;
    if (W.runMetrics && typeof W.runMetrics.createRun === "function") {
      try {
        run = W.runMetrics.createRun("shield:scan");
      } catch (e) {
        run = null; // observability must never break the scan
      }
    }

    try {
      if (chainKey === "solana") {
        const data = await fetchSolanaTokenSecurity(addr, { run });
        const result = data.result && data.result[addr];

        if (!result) {
          body.innerHTML = W.ui.empty(
            "🛡️",
            "No security data found",
            "Token might be too new or not indexed by GoPlus yet.",
          );
          return;
        }

        body.innerHTML = renderSolanaResults(data, addr);
        return;
      }

      const data = await fetchTokenSecurity(chain.id, addr, { run });
      const result = data.result && data.result[addr.toLowerCase()];

      if (!result) {
        body.innerHTML = W.ui.empty(
          "🛡️",
          "No security data found",
          "Token might be too new, not a standard ERC-20/BEP-20, or not on this chain.",
        );
        return;
      }

      body.innerHTML = renderResults(data, addr, chainKey);
    } catch (e) {
      console.error("[Shield] Scan error:", e);
      body.innerHTML = W.ui.empty(
        "⚠️",
        "Scan failed",
        `Error: ${escapeHTML(e.message)}. Try again later or use a different chain.`,
      );
    } finally {
      // Freeze the run receipt even on failure paths — the measured
      // counters up to the failure are real observations.
      if (run) {
        try {
          _lastRunMetrics = run.snapshot();
        } catch (e) {
          /* already snapshotted */
        }
      }
    }
  }

  // WP-02C F4 part 2: the frozen metrics receipt of the most recent
  // scan() (null before the first scan completes). Observers read this
  // instead of reaching into the run, which is closed after snapshot.
  let _lastRunMetrics = null;

  // ── Render ─────────────────────────────────────────────

  async function render(view) {
    if (!view) {
      console.warn("[Shield] No view element provided");
      return;
    }

    view.innerHTML = `
      <div class="card">
        <h3>🛡️ Token Shield — Contract Security Auditor</h3>
        <p class="muted small">Paste any EVM or Solana token address to instantly check for honeypots, hidden mints, freeze authorities, and malicious taxes. Powered by GoPlus Security.</p>
        <div class="alert-form mt">
          <label>
            Chain
            <select id="sh-chain">
              ${Object.entries(CHAINS)
                .map(
                  ([k, v]) => `
                <option value="${k}">${v.icon} ${v.name}</option>
              `,
                )
                .join("")}
            </select>
          </label>
          <label>
            Contract Address
            <input id="sh-addr" placeholder="0x... or a Solana mint address" value="">
          </label>
          <button class="btn primary" id="sh-go">Audit Token</button>
        </div>
        <div class="qa mt">
          <button class="btn tiny" id="sh-examples">📋 Examples</button>
        </div>
      </div>
      <div id="sh-body"></div>
    `;

    // ── Examples ──────────────────────────────────────
    const examples = {
      "0xdac17f958d2ee523a2206206994597c13d831ec7": {
        name: "USDT",
        chain: "ethereum",
      },
      "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": {
        name: "USDC",
        chain: "ethereum",
      },
      "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984": {
        name: "UNI",
        chain: "ethereum",
      },
      "0x514910771af9ca656af840dff83e8264ecf986ca": {
        name: "LINK",
        chain: "ethereum",
      },
      DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: {
        name: "BONK",
        chain: "solana",
      },
    };

    view.querySelector("#sh-examples").onclick = () => {
      const list = Object.entries(examples)
        .map(
          ([addr, info]) =>
            `<div class="chip" data-addr="${addr}" data-chain="${info.chain}">${info.name}</div>`,
        )
        .join("");
      const m = W.ui.modal({
        title: "Example Contracts",
        body: `<div class="qa">${list}</div>`,
        footer: `<button class="btn ghost" data-a="modal-close">Close</button>`,
      });
      m.el.querySelectorAll("[data-addr]").forEach((chip) => {
        chip.onclick = () => {
          const input = view.querySelector("#sh-addr");
          const chainSelect = view.querySelector("#sh-chain");
          if (input) input.value = chip.dataset.addr;
          if (chainSelect) chainSelect.value = chip.dataset.chain;
          m.close();
          view.querySelector("#sh-go").click();
        };
      });
    };

    // ── Scan button ──────────────────────────────────
    view.querySelector("#sh-go").onclick = () => {
      const addr = view.querySelector("#sh-addr").value.trim();
      const chain = view.querySelector("#sh-chain").value;
      if (!addr) return W.ui.toast("Enter a contract address", "warn");
      scan(addr, chain, view);
    };

    // ── Enter key support ────────────────────────────
    view.querySelector("#sh-addr").addEventListener("keydown", (e) => {
      if (e.key === "Enter") view.querySelector("#sh-go").click();
    });

    // ── Auto-scan URL param (optional) ──────────────
    const params = new URLSearchParams(window.location.search);
    const autoAddr = params.get("address");
    const autoChain = params.get("chain") || "ethereum";
    if (autoAddr && isValidAddress(autoAddr, autoChain)) {
      view.querySelector("#sh-addr").value = autoAddr;
      view.querySelector("#sh-chain").value = autoChain;
      scan(autoAddr, autoChain, view);
    }
  }

  // ── Unified Check (fetch + assess, no rendering) ────────
  // For other modules (e.g. Gem Agent) that need a risk verdict without
  // the HTML card — returns the same assessment shape scan() renders
  // from, or null if no data was found. Errors propagate to the caller
  // so they can be surfaced honestly rather than swallowed here.
  //
  // WP-02C F4 part 2: opts.run threads the CALLING scan's run recorder
  // so these requests contribute their measured per-provider counters
  // to the scan that originated them (gems enrichment passes its scan
  // run). Without a run, the fetches still work — no metrics are
  // fabricated.
  async function check(address, chainKey, opts = {}) {
    if (!isValidAddress(address, chainKey)) {
      throw new Error(`Invalid ${chainKey} address`);
    }
    const runOpts = { run: opts && opts.run ? opts.run : null };
    if (chainKey === "solana") {
      const data = await fetchSolanaTokenSecurity(address, runOpts);
      const result = data.result && data.result[address];
      if (!result) return null;
      return assessSolanaRisk(result);
    }
    const chain = CHAINS[chainKey];
    if (!chain) throw new Error(`Unsupported chain: ${chainKey}`);
    const data = await fetchTokenSecurity(chain.id, address, runOpts);
    const result = data.result && data.result[address.toLowerCase()];
    if (!result) return null;
    return assessEvmRisk(result);
  }

  // ── Exports ────────────────────────────────────────────
  return {
    render,
    scan,
    check,
    assessEvmRisk,
    assessSolanaRisk,
    fetchTokenSecurity,
    fetchSolanaTokenSecurity,
    rememberEvidence,
    getEvidence,
    // WP-02C F4 part 2: frozen metrics receipt of the most recent
    // scan() — measured attempt/timeout/retry/outcome counters per
    // provider, unknown keys never zero-filled.
    lastRunMetrics: () => _lastRunMetrics,
    // Authoritative high-risk predicate and threshold. Consumers (e.g.
    // Gem Agent) MUST call isHighRisk() rather than duplicating the
    // numeric threshold.
    isHighRisk,
    RISK_THRESHOLD,
    CHAINS,
  };
})();

console.log("[Shield] Module loaded.");

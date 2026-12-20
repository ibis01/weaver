// ═══════════════════════════════════════════════════════════════════
//   Gem Agent  — Token Hunter
//   Modules: walletGraph · securityAdapters · gems
//   Guarantees: attribute-safe escaping, https-only external URLs,
//   prototype-safe caches, bounded concurrency, per-scan caps,
//   composite risk veto, persistent deployer reputation.
// ═══════════════════════════════════════════════════════════════════

window.W = window.W || {};

// ═══════════════════════════════════════════════════════════════════
// MODULE 1 — W.walletGraph
// ═══════════════════════════════════════════════════════════════════

W.walletGraph = (() => {
  const MAX_NODES = 2000;
  const MAX_EDGES = 8000;
  const MAX_GRAPH_CACHE = 64;

  const CONF = Object.freeze({
    STRONG: 0.85,
    MEDIUM: 0.6,
    WEAK: 0.35,
  });

  const CO_TIMING_WINDOW_MS = 4000;
  const AMOUNT_TOLERANCE = 0.08;
  const MATERIAL_SHARE_PCT = 8;

  function newMap() {
    return Object.create(null);
  }

  function addrKey(chainKey, address) {
    if (typeof address !== "string" || !address) return null;
    if (typeof chainKey !== "string" || !chainKey) return null;
    return chainKey === "solana" ? address : address.toLowerCase();
  }

  function timingProximity(t1, t2) {
    if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
    const d = Math.abs(t1 - t2);
    if (d <= CO_TIMING_WINDOW_MS) return 1;
    if (d <= CO_TIMING_WINDOW_MS * 4) return 0.5;
    if (d <= CO_TIMING_WINDOW_MS * 20) return 0.2;
    return 0;
  }

  function amountProximity(a, b) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    if (a <= 0 && b <= 0) return 1;
    const denom = Math.max(Math.abs(a), Math.abs(b), 1);
    const delta = Math.abs(a - b) / denom;
    if (delta <= AMOUNT_TOLERANCE) return 1;
    if (delta <= AMOUNT_TOLERANCE * 3) return 0.5;
    return 0;
  }

  function sourceSimilarity(srcA, srcB) {
    if (!srcA || !srcB) return 0;
    if (srcA === srcB) return 0.5;
    return 0;
  }

  function makeUF(size) {
    const parent = new Int32Array(size);
    for (let i = 0; i < size; i++) parent[i] = i;
    function find(x) {
      let r = x;
      while (parent[r] !== r) r = parent[r];
      while (parent[x] !== r) {
        const n = parent[x];
        parent[x] = r;
        x = n;
      }
      return r;
    }
    function union(a, b) {
      const ra = find(a),
        rb = find(b);
      if (ra === rb) return false;
      parent[rb] = ra;
      return true;
    }
    return { find, union };
  }

  function buildHolderEdges(holders) {
    const nodes = [];
    const edges = [];
    if (!Array.isArray(holders) || holders.length < 2) return { nodes, edges };

    const idx = newMap();
    for (let i = 0; i < holders.length && nodes.length < MAX_NODES; i++) {
      const h = holders[i];
      if (!h || typeof h.address !== "string" || !h.address) continue;
      const key = h.address.toLowerCase();
      if (key in idx) continue;
      idx[key] = nodes.length;
      nodes.push({
        address: h.address,
        pct: Number(h.pct) || 0,
        boughtAt: Number(h.boughtAt) || 0,
        amount: Number(h.amount) || 0,
        fundingSource:
          typeof h.fundingSource === "string" ? h.fundingSource : null,
      });
    }
    if (nodes.length < 2) return { nodes, edges };

    outer: for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        if (edges.length >= MAX_EDGES) break outer;
        const a = nodes[i],
          b = nodes[j];

        const tScore = timingProximity(a.boughtAt, b.boughtAt);
        const aScore = amountProximity(a.amount, b.amount);
        const sScore = sourceSimilarity(a.fundingSource, b.fundingSource);

        let weight = 0;
        if (tScore && aScore) weight = Math.max(weight, tScore * aScore);
        if (sScore && tScore) weight = Math.max(weight, sScore * tScore * 0.8);
        if (sScore && aScore) weight = Math.max(weight, sScore * aScore * 0.6);

        if (weight >= CONF.WEAK) {
          edges.push({ a: i, b: j, weight, kind: "behavioral" });
        }
      }
    }
    return { nodes, edges };
  }

  function mergeFundingEdges(nodes, edges, fundingEdges) {
    if (!Array.isArray(fundingEdges) || !fundingEdges.length) return;
    const idx = newMap();
    for (let i = 0; i < nodes.length; i++)
      idx[nodes[i].address.toLowerCase()] = i;
    for (const fe of fundingEdges) {
      if (!fe || typeof fe.from !== "string" || typeof fe.to !== "string")
        continue;
      const ai = idx[fe.from.toLowerCase()];
      const bi = idx[fe.to.toLowerCase()];
      if (ai === undefined || bi === undefined) continue;
      const w = Number.isFinite(Number(fe.weight))
        ? Number(fe.weight)
        : CONF.STRONG;
      edges.push({
        a: ai,
        b: bi,
        weight: Math.max(0, Math.min(1, w)),
        kind: "funding",
      });
    }
  }

  function cluster(nodes, edges) {
    const uf = makeUF(nodes.length);
    const sorted = edges.slice().sort((x, y) => y.weight - x.weight);
    for (const e of sorted) {
      if (e.weight >= CONF.MEDIUM) uf.union(e.a, e.b);
    }

    const groups = newMap();
    for (let i = 0; i < nodes.length; i++) {
      const r = uf.find(i);
      if (!(r in groups)) groups[r] = [];
      groups[r].push(i);
    }

    const maxWeightByRoot = newMap();
    for (const e of edges) {
      const ra = uf.find(e.a);
      const rb = uf.find(e.b);
      if (ra !== rb) continue;
      const rs = String(ra);
      if (!(rs in maxWeightByRoot) || e.weight > maxWeightByRoot[rs]) {
        maxWeightByRoot[rs] = e.weight;
      }
    }

    const clusters = [];
    for (const rootStr of Object.keys(groups)) {
      const memberIdx = groups[rootStr];
      if (memberIdx.length < 2) continue;

      let totalPct = 0;
      let totalAmount = 0;
      const addrs = [];
      for (const i of memberIdx) {
        totalPct += nodes[i].pct;
        totalAmount += nodes[i].amount;
        addrs.push(nodes[i].address);
      }

      const confidence = Math.min(1, maxWeightByRoot[rootStr] || 0);
      clusters.push({
        members: addrs,
        memberCount: memberIdx.length,
        totalPct,
        totalAmount,
        confidence,
        material: totalPct >= MATERIAL_SHARE_PCT && memberIdx.length >= 3,
      });
    }

    clusters.sort((a, b) => b.totalPct - a.totalPct);
    return clusters;
  }

  function analyse(chainKey, address, holders, fundingEdges) {
    const key = addrKey(chainKey, address);
    if (!key) return null;

    const { nodes, edges } = buildHolderEdges(holders);
    if (!nodes || nodes.length < 2) {
      return {
        clusters: [],
        materialClusters: [],
        clusteredSharePct: 0,
        topClusterPct: 0,
        nodeCount: nodes ? nodes.length : 0,
        edgeCount: 0,
        truncated: false,
      };
    }

    mergeFundingEdges(nodes, edges, fundingEdges);

    const truncated = nodes.length >= MAX_NODES || edges.length >= MAX_EDGES;
    const clusters = cluster(nodes, edges);

    const pctByAddr = newMap();
    for (const n of nodes) pctByAddr[n.address.toLowerCase()] = n.pct;

    const seen = newMap();
    let clusteredShare = 0;
    for (const c of clusters) {
      for (const a of c.members) {
        const k = a.toLowerCase();
        if (!(k in seen)) {
          seen[k] = 1;
          clusteredShare += pctByAddr[k] || 0;
        }
      }
    }

    return {
      clusters,
      materialClusters: clusters.filter((c) => c.material),
      clusteredSharePct: clusteredShare,
      topClusterPct: clusters.length ? clusters[0].totalPct : 0,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      truncated,
    };
  }

  let cache = newMap();
  let cacheOrder = [];

  function cacheKey(chainKey, address) {
    const k = addrKey(chainKey, address);
    return k ? chainKey + ":" + k : null;
  }

  function get(chainKey, address) {
    const k = cacheKey(chainKey, address);
    if (!k) return null;
    return cache[k] || null;
  }

  function set(chainKey, address, report) {
    const k = cacheKey(chainKey, address);
    if (!k) return;
    cache[k] = report;
    cacheOrder.push(k);
    while (cacheOrder.length > MAX_GRAPH_CACHE) {
      const evict = cacheOrder.shift();
      delete cache[evict];
    }
  }

  function summarise(report) {
    if (!report) return "";
    if (!report.clusters.length) return "No behavioural clusters detected";
    const top = report.clusters[0];
    const pct = top.totalPct.toFixed(1);
    const conf = Math.round(top.confidence * 100);
    const mat = report.materialClusters.length
      ? ` · ${report.materialClusters.length} material`
      : "";
    return `${top.memberCount} wallets · ${pct}% supply · ${conf}% conf${mat}`;
  }

  function riskContribution(report) {
    if (!report) return { weight: 0, flags: [] };
    const flags = [];
    let weight = 0;

    if (report.materialClusters.length >= 1) {
      const top = report.materialClusters[0];
      const pct = top.totalPct;
      const conf = top.confidence;
      if (pct >= 20 && conf >= CONF.STRONG) {
        weight += 35;
        flags.push(
          `🚩 ${top.memberCount} linked wallets hold ${pct.toFixed(1)}% (${Math.round(conf * 100)}% conf)`,
        );
      } else if (pct >= 12 && conf >= CONF.MEDIUM) {
        weight += 20;
        flags.push(
          `⚠️ ${top.memberCount} linked wallets hold ${pct.toFixed(1)}%`,
        );
      } else if (pct >= MATERIAL_SHARE_PCT) {
        weight += 10;
        flags.push(
          `ℹ️ ${top.memberCount} weakly-linked wallets hold ${pct.toFixed(1)}%`,
        );
      }
    }

    if (report.clusteredSharePct >= 40) {
      weight += 15;
      flags.push(
        `⚠️ ${report.clusteredSharePct.toFixed(1)}% of supply sits in behavioural clusters`,
      );
    }

    return { weight: Math.min(50, weight), flags };
  }

  return {
    analyse,
    get,
    set,
    summarise,
    riskContribution,
    _internal: {
      addrKey,
      timingProximity,
      amountProximity,
      sourceSimilarity,
      buildHolderEdges,
      mergeFundingEdges,
      cluster,
      CONF,
      resetCache: () => {
        cache = newMap();
        cacheOrder = [];
      },
    },
  };
})();

console.log(
  "[WalletGraph] Module loaded — behavioural clustering, prototype-safe.",
);

// ═══════════════════════════════════════════════════════════════════
// MODULE 2 — W.securityAdapters
// ═══════════════════════════════════════════════════════════════════

W.securityAdapters = (() => {
  const TIMEOUT_MS = 9000;
  const GOPLUS_BASE = "https://api.gopluslabs.io/api/v1";
  const RUGCHECK_BASE = "https://api.rugcheck.xyz/v1";
  const HONEYPOT_BASE = "https://api.honeypot.is/v2";

  const GOPLUS_CHAIN_IDS = Object.freeze({
    ethereum: "1",
    bsc: "56",
    polygon: "137",
    arbitrum: "42161",
    avalanche: "43114",
    optimism: "10",
  });

  // FIX: Removed Base (8453) because honeypot.is does not support it.
  const HONEYPOT_CHAINS = Object.freeze({
    ethereum: "1",
    bsc: "56",
    arbitrum: "42161",
    polygon: "137",
    avalanche: "43114",
  });

  async function fetchJson(url, opts = {}) {
    // WP-02 Phase B: discovery ingestion flows through the resilient
    // provider-fetch layer — bounded deterministic retries, Retry-After
    // honoring on 429/503, per-origin concurrency cap, circuit-breaker
    // integration and run metrics. The caller-facing contract is
    // unchanged: the parsed JSON body resolves on success; a rejected
    // promise carries the outcome kind plus reason in its message, and
    // a provider-confirmed empty result is resolved as data (never
    // laundered into a transport error).
    if (!W.providerFetch || typeof W.providerFetch.fetchJson !== "function") {
      throw new Error("provider-fetch:module-missing");
    }
    const res = await W.providerFetch.fetchJson(url, {
      timeoutMs: TIMEOUT_MS,
      attempts: opts.attempts || 2,
      schema: opts.schema || null,
      isEmpty: opts.isEmpty || null,
      guardKey: opts.guardKey || null,
      run: opts.run || null,
    });
    if (res.ok) return res.value;
    const detail =
      res.errors && res.errors.length ? res.errors.join(",") : res.kind;
    throw new Error(res.kind + ":" + detail);
  }

  function bool(v) {
    if (v === true || v === "1" || v === 1) return true;
    if (v === false || v === "0" || v === 0) return false;
    return null;
  }

  // WP-02C F4 closure — provider numeric normalization (unknown != zero).
  //
  // The previous local parser (`Number(v)` + isFinite) coerced
  // Number(null) === 0, Number("") === 0, Number("  ") === 0 and
  // Number(false) === 0, so a MISSING provider measurement entered the
  // risk-v1 inputs as a measured zero — fabricating "zero tax" and
  // "zero concentration" conclusions for absent data. That was
  // receipted as finding F4 ("disclosed, not changed") and this is the
  // authorized closure.
  //
  // Contract (mirrors js/intelligence/numeric.js, the canonical
  // authority, which is reused here whenever it is loaded):
  //   - Explicitly REJECTED → null (unknown): null, undefined, empty or
  //     whitespace-only strings, booleans, arrays, objects, NaN,
  //     ±Infinity, malformed numeric strings ("1.2.3", "12abc", "1e").
  //   - Preserved: legitimate MEASURED zeros ("0", 0, "0.0" inside the
  //     domain) — a real zero is an observation, never laundered into
  //     unknown and never into a fabricated value.
  //   - Provider-specific VALID DOMAINS are enforced on top: a finite
  //     value outside the domain is invalid data (null), never clamped
  //     — clamping would launder malformed provider data into a
  //     plausible reading.
  function numStrict(v) {
    const N = W.numericIntegrity;
    if (N && typeof N.parseFiniteNumber === "function") {
      return N.parseFiniteNumber(v);
    }
    // Strict fallback with the same contract for environments that
    // load gems.js without the WP-01 numeric module.
    if (typeof v !== "number" && typeof v !== "string") return null;
    if (typeof v === "string" && v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // Fractions in [0, 1]: GoPlus buy_tax/sell_tax/owner_percent/
  // top_10_holder_rate and RugCheck creatorBalance are fractions of
  // total supply (a measured 0 keeps its meaning).
  function numFraction01(v) {
    const n = numStrict(v);
    return n !== null && n >= 0 && n <= 1 ? n : null;
  }

  // Percentages in [0, 100]: RugCheck topHoldersPercent and the
  // honeypot.is simulation taxes arrive as percent numbers.
  function numPercent0100(v) {
    const n = numStrict(v);
    return n !== null && n >= 0 && n <= 100 ? n : null;
  }

  async function fromGoPlus(chainKey, address, opts = {}) {
    const chainId = GOPLUS_CHAIN_IDS[chainKey];
    if (!chainId)
      return { source: "goplus", ok: false, reason: "unsupported-chain" };
    if (typeof address !== "string" || !address) {
      return { source: "goplus", ok: false, reason: "no-address" };
    }
    const url = `${GOPLUS_BASE}/token_security/${chainId}?contract_addresses=${encodeURIComponent(address)}`;
    let json;
    try {
      json = await fetchJson(url, { run: opts.run || null });
    } catch (e) {
      return { source: "goplus", ok: false, reason: e.message };
    }

    const entry = json && json.result && json.result[address.toLowerCase()];
    if (!entry) return { source: "goplus", ok: false, reason: "no-data" };

    const notAssessed = [];
    if (entry.is_honeypot === undefined) notAssessed.push("honeypot");
    if (entry.cannot_sell_all === undefined)
      notAssessed.push("cannot_sell_all");
    if (entry.is_mintable === undefined) notAssessed.push("mintable");
    if (entry.lp_holder_count === undefined)
      notAssessed.push("lp_holder_count");

    // WP-02C F4: GoPlus reports fractions of supply ("0.1" = 10%).
    // Missing/malformed/out-of-domain (e.g. "2" = 200%) → null, never 0.
    const buyTax = numFraction01(entry.buy_tax);
    const sellTax = numFraction01(entry.sell_tax);
    const ownerPct = numFraction01(entry.owner_percent);
    const top10 = numFraction01(entry.top_10_holder_rate);

    return {
      source: "goplus",
      ok: true,
      honeypot: bool(entry.is_honeypot),
      canSell:
        bool(entry.cannot_sell_all) === true
          ? false
          : bool(entry.cannot_sell_all) === false
            ? true
            : null,
      ownerCanMint: bool(entry.is_mintable),
      liquidityLocked: null,
      lockDurationDays: null,
      ownerBalancePct: ownerPct !== null ? ownerPct * 100 : null,
      top10Pct: top10 !== null ? top10 * 100 : null,
      buyTax: buyTax !== null ? buyTax * 100 : null,
      sellTax: sellTax !== null ? sellTax * 100 : null,
      rawFlags: Array.isArray(entry.risk_flags) ? entry.risk_flags : [],
      notAssessed,
    };
  }

  async function fromRugCheck(chainKey, address, opts = {}) {
    if (chainKey !== "solana")
      return { source: "rugcheck", ok: false, reason: "unsupported-chain" };
    if (typeof address !== "string" || !address) {
      return { source: "rugcheck", ok: false, reason: "no-address" };
    }
    const url = `${RUGCHECK_BASE}/tokens/${encodeURIComponent(address)}/report/summary`;
    let json;
    try {
      json = await fetchJson(url, { run: opts.run || null });
    } catch (e) {
      return { source: "rugcheck", ok: false, reason: e.message };
    }

    const risks = Array.isArray(json.risks) ? json.risks : [];
    const riskNames = risks
      .map((r) => (r && (r.name || r.type)) || "")
      .filter(Boolean);
    const has = (needle) =>
      riskNames.some((n) => n.toLowerCase().includes(needle));

    const notAssessed = [];
    if (json.mintAuthority === undefined) notAssessed.push("mint_authority");
    if (json.freezeAuthority === undefined)
      notAssessed.push("freeze_authority");
    if (json.topHoldersPercent === undefined) notAssessed.push("top_holders");

    // WP-02C F4: creatorBalance is a supply fraction (×100 → %);
    // topHoldersPercent arrives already as a percent (0–100, no
    // conversion); the provider risk score is any finite number.
    // Missing/malformed/out-of-domain → null, never 0.
    const creatorBalance = numFraction01(json.creatorBalance);
    const topHolders = numPercent0100(json.topHoldersPercent);

    return {
      source: "rugcheck",
      ok: true,
      honeypot: has("honeypot") || null,
      canSell: has("cannot sell") ? false : null,
      ownerCanMint:
        bool(json.mintAuthority) === true
          ? true
          : bool(json.mintAuthority) === false
            ? false
            : null,
      liquidityLocked: has("lp unlocked")
        ? false
        : has("lp locked")
          ? true
          : null,
      lockDurationDays: null,
      ownerBalancePct: creatorBalance !== null ? creatorBalance * 100 : null,
      top10Pct: topHolders !== null ? topHolders : null,
      buyTax: null,
      sellTax: null,
      rawFlags: riskNames,
      notAssessed,
      providerScore: numStrict(json.score),
    };
  }

  async function fromHoneypotIs(chainKey, address, opts = {}) {
    const chain = HONEYPOT_CHAINS[chainKey];
    if (!chain)
      return { source: "honeypot", ok: false, reason: "unsupported-chain" };
    if (typeof address !== "string" || !address) {
      return { source: "honeypot", ok: false, reason: "no-address" };
    }
    const url = `${HONEYPOT_BASE}/IsHoneypot?address=${encodeURIComponent(address)}&chainID=${encodeURIComponent(chain)}`;
    let json;
    try {
      json = await fetchJson(url, { run: opts.run || null });
    } catch (e) {
      return { source: "honeypot", ok: false, reason: e.message };
    }

    const flags = [];
    if (json.honeypotResult && json.honeypotResult.isHoneypot === true)
      flags.push("honeypot");
    if (Array.isArray(json.summary && json.summary.flags))
      flags.push(...json.summary.flags);

    const simulationSuccess = json.simulationSuccess === true;
    // WP-02C F4: honeypot.is reports taxes as percent numbers (0–100).
    // Missing simulation output or a malformed/out-of-domain value is
    // unknown — it must not render as a measured 0% tax.
    const buyTax = numPercent0100(
      json.simulationResult && json.simulationResult.buyTax,
    );
    const sellTax = numPercent0100(
      json.simulationResult && json.simulationResult.sellTax,
    );

    const notAssessed = [];
    if (!simulationSuccess) notAssessed.push("simulation");

    return {
      source: "honeypot",
      ok: true,
      honeypot: json.honeypotResult
        ? bool(json.honeypotResult.isHoneypot)
        : null,
      canSell: simulationSuccess
        ? json.simulationResult && json.simulationResult.sellTax !== undefined
          ? true
          : null
        : null,
      ownerCanMint: null,
      liquidityLocked: null,
      lockDurationDays: null,
      ownerBalancePct: null,
      top10Pct: null,
      buyTax: buyTax !== null ? buyTax : null,
      sellTax: sellTax !== null ? sellTax : null,
      rawFlags: flags,
      notAssessed,
    };
  }

  function mergeAssessments(list) {
    const merged = {
      source: list.map((a) => a.source).join("+"),
      ok: true,
      honeypot: null,
      canSell: null,
      ownerCanMint: null,
      liquidityLocked: null,
      lockDurationDays: null,
      ownerBalancePct: null,
      top10Pct: null,
      buyTax: null,
      sellTax: null,
      rawFlags: [],
      notAssessed: [],
    };

    for (const a of list) {
      if (a.honeypot === true) merged.honeypot = true;
      else if (merged.honeypot === null && a.honeypot === false)
        merged.honeypot = false;

      if (a.canSell === false) merged.canSell = false;
      else if (merged.canSell === null && a.canSell === true)
        merged.canSell = true;

      if (a.ownerCanMint === true) merged.ownerCanMint = true;
      else if (merged.ownerCanMint === null && a.ownerCanMint === false)
        merged.ownerCanMint = false;

      if (a.liquidityLocked === false) merged.liquidityLocked = false;
      else if (merged.liquidityLocked === null && a.liquidityLocked === true)
        merged.liquidityLocked = true;

      if (a.lockDurationDays !== null && a.lockDurationDays !== undefined) {
        merged.lockDurationDays =
          merged.lockDurationDays === null
            ? a.lockDurationDays
            : Math.min(merged.lockDurationDays, a.lockDurationDays);
      }
      if (a.ownerBalancePct !== null) {
        merged.ownerBalancePct =
          merged.ownerBalancePct === null
            ? a.ownerBalancePct
            : Math.max(merged.ownerBalancePct, a.ownerBalancePct);
      }
      if (a.top10Pct !== null) {
        merged.top10Pct =
          merged.top10Pct === null
            ? a.top10Pct
            : Math.max(merged.top10Pct, a.top10Pct);
      }
      if (a.buyTax !== null) {
        merged.buyTax =
          merged.buyTax === null ? a.buyTax : Math.max(merged.buyTax, a.buyTax);
      }
      if (a.sellTax !== null) {
        merged.sellTax =
          merged.sellTax === null
            ? a.sellTax
            : Math.max(merged.sellTax, a.sellTax);
      }

      merged.rawFlags.push(...(a.rawFlags || []));
      merged.notAssessed.push(...(a.notAssessed || []));
    }

    merged.rawFlags = Array.from(new Set(merged.rawFlags));
    merged.notAssessed = Array.from(new Set(merged.notAssessed));
    return merged;
  }

  async function assess(chainKey, address, { merge = false, run = null } = {}) {
    const calls = [];
    if (chainKey === "solana") {
      calls.push(fromRugCheck(chainKey, address, { run }));
      if (merge) calls.push(fromHoneypotIs(chainKey, address, { run }));
    } else {
      calls.push(fromGoPlus(chainKey, address, { run }));
      if (merge) calls.push(fromHoneypotIs(chainKey, address, { run }));
    }
    const results = await Promise.allSettled(calls);
    const ok = results
      .filter((r) => r.status === "fulfilled" && r.value && r.value.ok)
      .map((r) => r.value);
    if (!ok.length) {
      return {
        ok: false,
        reason: "all-providers-failed",
        attempts: results.length,
      };
    }
    if (ok.length === 1) return { ...ok[0], ok: true };
    return mergeAssessments(ok);
  }

  return {
    assess,
    fromGoPlus,
    fromRugCheck,
    fromHoneypotIs,
    GOPLUS_CHAIN_IDS,
    HONEYPOT_CHAINS,
    // WP-02C F4: the strict provider-numeric family replaces the
    // coercion-based num() (unknown != zero, provider domains enforced).
    _internal: {
      mergeAssessments,
      bool,
      numStrict,
      numFraction01,
      numPercent0100,
    },
  };
})();

console.log(
  "[SecurityAdapters] Module loaded — GoPlus / RugCheck / honeypot.is.",
);

// ═══════════════════════════════════════════════════════════════════
// MODULE 3 — W.gems
// ═══════════════════════════════════════════════════════════════════

W.gems = (() => {
  const DEXSCREENER_API = "https://api.dexscreener.com";

  const CHAINS = Object.freeze({
    solana: "🟣",
    ethereum: "🔷",
    base: "🔵",
    bsc: "🟡",
    arbitrum: "🔺",
    polygon: "🟪",
    avalanche: "❄️",
  });

  const SCORE_VERSION = "gem-v2"; // WP-02 Phase C: missing-input honesty (gem-v1 zero-substituted missing inputs)
  const RISK_VERSION = "risk-v1";

  const MAX_FRESH_SHIELD_PER_SCAN = 12;
  const SHIELD_CONCURRENCY = 4;
  const MAX_FRESH_DEPLOYER_PER_SCAN = 6;
  const DEPLOYER_CONCURRENCY = 1;
  const SHIELD_CACHE_TTL = 300000;
  const FETCH_TIMEOUT_MS = 9000;

  const DEPLOYER_STORE_KEY = "gems.deployerHistory.v1";
  const DEPLOYER_STORE_MAX = 500;

  const DEPLOYER_BACKOFF_MS = 5 * 60 * 1000;
  let deployerBackoffUntil = 0;

  const RECENT_KEY = "gems.recent.v1";
  const RECENT_MAX = 50;
  const RECENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  // ── WP-02C F5: canonical numeric admission inside the gems scope ──
  // The securityAdapters numStrict/numPercent0100 helpers live in the
  // sibling provider-adapter IIFE and are not in scope here. The risk
  // pipeline reuses the SAME canonical contract, taken directly from
  // the numeric-integrity authority (W.numericIntegrity — the single
  // strict-parsing authority), with the same documented fallback that
  // score()'s toNum uses for legacy environments. Contract: unknown
  // parses to null (never 0); measured zeros are preserved; domain
  // violations are unknown, never clamped.
  function gemsNumStrict(v) {
    const N = W.numericIntegrity;
    if (N && typeof N.parseFiniteNumber === "function") {
      return N.parseFiniteNumber(v);
    }
    if (typeof v !== "number" && typeof v !== "string") return null;
    if (typeof v === "string" && v.trim() === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // Percentages in [0, 100]: the holder-concentration domain.
  function gemsNumPercent0100(v) {
    const n = gemsNumStrict(v);
    return n !== null && n >= 0 && n <= 100 ? n : null;
  }

  function loadRecentGems() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const cutoff = Date.now() - RECENT_TTL_MS;
      return parsed.filter(
        (e) =>
          e &&
          typeof e === "object" &&
          Number.isFinite(e.observedAt) &&
          e.observedAt >= cutoff &&
          e.pair &&
          e.pair.baseToken &&
          typeof e.pair.baseToken.address === "string",
      );
    } catch (_) {
      return [];
    }
  }

  function saveRecentGems(list) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn("[Gems] Failed to write recent-gems cache:", e && e.message);
    }
  }

  function gemCacheKey(g) {
    const addr = g && g.pair && g.pair.baseToken && g.pair.baseToken.address;
    const chain = g && g.pair && g.pair.chainId;
    if (typeof addr !== "string" || !addr) return null;
    if (typeof chain !== "string" || !chain) return null;
    return chain + ":" + addr;
  }

  function projectGemForCache(g) {
    const p = (g && g.pair) || {};
    const b = p.baseToken || {};
    const a = (g && g.analysis) || {};
    return {
      pair: {
        chainId: typeof p.chainId === "string" ? p.chainId : null,
        pairAddress: typeof p.pairAddress === "string" ? p.pairAddress : null,
        url: typeof p.url === "string" ? p.url : null,
        priceUsd: p.priceUsd != null ? p.priceUsd : null,
        pairCreatedAt: p.pairCreatedAt != null ? p.pairCreatedAt : null,
        baseToken: {
          address: typeof b.address === "string" ? b.address : null,
          symbol: typeof b.symbol === "string" ? b.symbol : null,
          name: typeof b.name === "string" ? b.name : null,
        },
        liquidity:
          p.liquidity && typeof p.liquidity === "object" ? p.liquidity : null,
        volume: p.volume && typeof p.volume === "object" ? p.volume : null,
        priceChange:
          p.priceChange && typeof p.priceChange === "object"
            ? p.priceChange
            : null,
        txns: p.txns && typeof p.txns === "object" ? p.txns : null,
        discoverySources: Array.isArray(p.discoverySources)
          ? p.discoverySources.slice()
          : [],
      },
      analysis: {
        score: Number.isFinite(a.score) ? a.score : null,
        verdict: Array.isArray(a.verdict)
          ? [String(a.verdict[0] || ""), String(a.verdict[1] || "")]
          : null,
        reasons: Array.isArray(a.reasons) ? a.reasons.slice(0, 10) : [],
        scoreVersion:
          typeof a.scoreVersion === "string" ? a.scoreVersion : null,
        ageH: Number.isFinite(a.ageH) ? a.ageH : null,
        liq: Number.isFinite(a.liq) ? a.liq : null,
        vol: Number.isFinite(a.vol) ? a.vol : null,
        h1: Number.isFinite(a.h1) ? a.h1 : null,
        h6: Number.isFinite(a.h6) ? a.h6 : null,
        h24: Number.isFinite(a.h24) ? a.h24 : null,
        // WP-02A Phase C: the cache preserves the explicit record of
        // which scoring components were skipped for missing evidence —
        // a cached incomplete gem stays incomplete.
        dataGaps: Array.isArray(a.dataGaps) ? a.dataGaps.slice(0, 12) : [],
      },
      risk:
        g && g.risk
          ? {
              risk: Number.isFinite(g.risk.risk) ? g.risk.risk : null,
              flags: Array.isArray(g.risk.flags)
                ? g.risk.flags.slice(0, 5).map((f) => ({
                    weight: Number.isFinite(f.weight) ? f.weight : 0,
                    text: typeof f.text === "string" ? f.text : "",
                  }))
                : [],
              verdict:
                g.risk.verdict && typeof g.risk.verdict === "object"
                  ? {
                      key: String(g.risk.verdict.key || ""),
                      label: String(g.risk.verdict.label || ""),
                      cls: String(g.risk.verdict.cls || ""),
                    }
                  : null,
              version:
                typeof g.risk.version === "string" ? g.risk.version : null,
            }
          : null,
      observedAt: Date.now(),
    };
  }

  function mergeRecentGems(newEntries) {
    const existing = loadRecentGems();
    const byKey = new Map();
    for (const e of existing) {
      const k = gemCacheKey(e);
      if (k) byKey.set(k, e);
    }
    for (const e of newEntries) {
      const k = gemCacheKey(e);
      if (k) byKey.set(k, e);
    }
    const merged = Array.from(byKey.values());
    merged.sort((x, y) => {
      // WP-02 Phase C: deterministic presentation ordering.
      // 1) Entries with a MEASURED score sort before entries without
      //    one — a missing score is never coerced to 0 to compete
      //    against measured evidence.
      const fx = Number.isFinite(x && x.analysis && x.analysis.score);
      const fy = Number.isFinite(y && y.analysis && y.analysis.score);
      if (fx !== fy) return fx ? -1 : 1;
      if (fx && fy) {
        const sx = x.analysis.score;
        const sy = y.analysis.score;
        if (sy !== sx) return sy - sx;
      }
      // 2) Newer observations first.
      const ox = (x && x.observedAt) || 0;
      const oy = (y && y.observedAt) || 0;
      if (oy !== ox) return oy - ox;
      // 3) Explicit final tie-break on the canonical cache key —
      //    ordering never depends on insertion order.
      const kx = gemCacheKey(x) || "";
      const ky = gemCacheKey(y) || "";
      if (kx !== ky) return kx < ky ? -1 : 1;
      return 0;
    });
    const capped = merged.slice(0, RECENT_MAX);
    saveRecentGems(capped);
    return capped;
  }

  function hoursAgoText(ts) {
    const h = (Date.now() - ts) / 3.6e6;
    if (h < 1) return "just now";
    if (h < 48) return Math.round(h) + "h ago";
    return Math.round(h / 24) + "d ago";
  }

  function renderCachedGems(body, filters) {
    const cached = loadRecentGems();
    if (!cached.length) return false;

    const filtered = cached.filter((g) => {
      if (filters.chainFilter && g.pair.chainId !== filters.chainFilter)
        return false;
      if (
        filters.hideRisk &&
        g.risk &&
        g.risk.verdict &&
        g.risk.verdict.key === "danger"
      )
        return false;
      if (
        filters.onlyPass &&
        (!g.risk || !g.risk.verdict || g.risk.verdict.key !== "pass")
      )
        return false;
      return true;
    });

    if (!filtered.length) return false;

    console.log(
      "[Gems] Offline — rendering " + filtered.length + " cached memes",
    );

    const banner =
      '<div class="card cached-banner">' +
      '<div class="watch-head"><h3>🕒 Recently observed — cached</h3></div>' +
      '<p class="muted small">The live scan could not reach DEX Screener. ' +
      "Showing " +
      filtered.length +
      " meme" +
      (filtered.length === 1 ? "" : "s") +
      " observed on this device within the last 7 days. Prices and scores are " +
      "from the observation time — they may be stale. Refresh when back online " +
      "for fresh data.</p>" +
      "</div>";

    body.innerHTML =
      banner +
      '<div class="grid-2">' +
      filtered
        .map((g) => {
          g._cachedAt = g.observedAt;
          return _renderGemCard(g);
        })
        .join("") +
      "</div>";

    body.querySelectorAll("[data-shield-check]").forEach((btn) => {
      const row = document.createElement("div");
      row.className = "kv-row";
      row.innerHTML =
        '<span class="muted">Security</span><span>🛡️ Shield: not checked (offline)</span>';
      btn.replaceWith(row);
    });

    return true;
  }

  const RISK_WEIGHTS = Object.freeze({
    honeypot: 100,
    cannotSell: 100,
    highSellTax: 20,
    midSellTax: 10,
    simulationUnavailable: 10,
    deployerRugHistory: 50,
    deployerSerialLauncher: 30,
    ownerCanMint: 30,
    liquidityUnlockedNew: 25,
    liquidityShortLock: 15,
    concentrationExtreme: 25,
    concentrationHigh: 15,
    sybilPattern: 30,
    microLiquidity: 20,
    newPairHighMomentum: 15,
    ownerRetainsSupply: 20,
  });

  const VERDICT = Object.freeze({
    PASS: { key: "pass", label: "✅ Pass", cls: "verdict-pass" },
    CAUTION: { key: "caution", label: "⚠️ Caution", cls: "verdict-caution" },
    DANGER: { key: "danger", label: "🚫 Danger", cls: "verdict-danger" },
    UNKNOWN: { key: "unknown", label: "❔ Unverified", cls: "verdict-unknown" },
  });

  function esc(v) {
    if (v === null || v === undefined) return "";
    const s = String(v);
    if (!/[&<>"']/.test(s)) return s;
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeExternalUrl(u) {
    if (typeof u !== "string" || !u) return null;
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== "https:") return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function newMap() {
    return Object.create(null);
  }

  function chainTag(chain) {
    const emoji = CHAINS[chain] || "⛓️";
    return `<span class="tag rank">${emoji} ${esc(chain)}</span>`;
  }

  function kfmt(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return "0";
    const abs = Math.abs(v);
    if (abs >= 1e9) return (v / 1e9).toFixed(1) + "B";
    if (abs >= 1e6) return (v / 1e6).toFixed(1) + "M";
    if (abs >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return v.toFixed(0);
  }

  // ── WP-02A Phase C: presentation honesty helpers ─────────────
  // The shared W.fmt.pct / kfmt render unknown values as "0.00%" /
  // "0" — a zero-fill in the presentation layer. The gem card renders
  // an UNMEASURED analysis field as an explicit em dash instead; a
  // MEASURED zero keeps its "0" rendering.
  function moneyOrDash(n) {
    // WP-02C F3 closure (display honesty): the previous guard
    // `Number.isFinite(Number(n))` re-coerced its input — Number(null)
    // === 0 and Number("") === 0 — so an UNKNOWN value still rendered
    // as a measured "$0". The guard now tests the RAW value: only a
    // genuine finite number renders as money (a measured 0 keeps its
    // "$0"), null/undefined/whitespace/booleans render the em-dash
    // sentinel.
    return Number.isFinite(n) ? "$" + kfmt(n) : "—";
  }
  function pctOrDash(n) {
    return Number.isFinite(n) ? W.fmt.pct(n) : "—";
  }

  function ageText(hours) {
    const h = Number(hours);
    if (!Number.isFinite(h) || h < 0) return "—";
    if (h < 1) return "<1h";
    if (h < 48) return Math.round(h) + "h";
    return Math.round(h / 24) + "d";
  }

  function pctBucket(n) {
    const v = Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
    return Math.round(v / 10) * 10;
  }

  function shieldCacheKey(address, chainKey) {
    if (typeof address !== "string" || !address.trim()) return null;
    if (typeof chainKey !== "string" || !chainKey) return null;
    if (!CHAINS[chainKey]) return null;
    const normalized = chainKey === "solana" ? address : address.toLowerCase();
    return chainKey + ":" + normalized;
  }

  function loadDeployerStore() {
    try {
      const raw = localStorage.getItem(DEPLOYER_STORE_KEY);
      if (!raw) return newMap();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return newMap();
      const out = newMap();
      for (const k of Object.keys(parsed)) {
        const v = parsed[k];
        if (v && typeof v === "object") {
          const rugs = Number(v.rugs);
          const tokens = Number(v.tokens);
          const lastSeen = Number(v.lastSeen);
          out[k] = {
            rugs: Number.isFinite(rugs) && rugs > 0 ? Math.floor(rugs) : 0,
            tokens:
              Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 0,
            lastSeen: Number.isFinite(lastSeen) && lastSeen > 0 ? lastSeen : 0,
          };
        }
      }
      return out;
    } catch {
      return newMap();
    }
  }

  let deployerStore = loadDeployerStore();

  function saveDeployerStore() {
    try {
      const keys = Object.keys(deployerStore);
      if (keys.length > DEPLOYER_STORE_MAX) {
        keys
          .sort(
            (a, b) =>
              (deployerStore[a].lastSeen || 0) -
              (deployerStore[b].lastSeen || 0),
          )
          .slice(0, keys.length - DEPLOYER_STORE_MAX)
          .forEach((k) => {
            delete deployerStore[k];
          });
      }
      localStorage.setItem(DEPLOYER_STORE_KEY, JSON.stringify(deployerStore));
    } catch (e) {
      console.warn("[Gems] Deployer store write failed:", e && e.message);
    }
  }

  function deployerStoreKey(chainKey, deployer) {
    if (typeof deployer !== "string" || !deployer.trim()) return null;
    if (!CHAINS[chainKey]) return null;
    const norm = chainKey === "solana" ? deployer : deployer.toLowerCase();
    return chainKey + ":" + norm;
  }

  function getDeployerHistory(chainKey, deployer) {
    const k = deployerStoreKey(chainKey, deployer);
    if (!k) return null;
    return deployerStore[k] || null;
  }

  function recordDeployerSeen(chainKey, deployer, isRug) {
    const k = deployerStoreKey(chainKey, deployer);
    if (!k) return;
    const cur = deployerStore[k] || { rugs: 0, tokens: 0, lastSeen: 0 };
    cur.tokens += 1;
    if (isRug) cur.rugs += 1;
    cur.lastSeen = Date.now();
    deployerStore[k] = cur;
    saveDeployerStore();
  }

  function isShieldEligible(gem) {
    const addr =
      gem && gem.pair && gem.pair.baseToken ? gem.pair.baseToken.address : null;
    if (typeof addr !== "string" || !addr.trim()) return false;
    const chainKey = gem.pair.chainId;
    if (!chainKey || !CHAINS[chainKey]) return false;
    if (!W.shield || !W.shield.CHAINS || !W.shield.CHAINS[chainKey]) {
      return !!W.securityAdapters;
    }
    return true;
  }

  function isHighRisk(shield) {
    if (!shield) return false;
    return (
      W.shield &&
      typeof W.shield.isHighRisk === "function" &&
      W.shield.isHighRisk(shield)
    );
  }

  function computeRiskAssessment(gem, shield, observation, graphReport) {
    const flags = [];
    let risk = 0;
    const add = (weight, text) => {
      risk += weight;
      flags.push({ weight, text });
    };

    const pair = gem && gem.pair;
    const analysis = gem && gem.analysis;
    const chainKey = pair && pair.chainId;
    const baseToken = (pair && pair.baseToken) || {};

    let shieldPresent = false;
    if (shield && !shield.unsupported && !shield.error && !shield.noData) {
      shieldPresent = true;

      if (isHighRisk(shield)) {
        add(RISK_WEIGHTS.honeypot, "🚩 Shield identified high risk");
      }

      const honeypot =
        shield.honeypot === true ||
        shield.isHoneypot === true ||
        shield.canSell === false ||
        shield.sellable === false;
      if (honeypot) add(RISK_WEIGHTS.honeypot, "🚩 Honeypot — cannot sell");

      const canMint =
        shield.ownerCanMint === true ||
        shield.mintable === true ||
        shield.canMint === true;
      if (canMint)
        add(RISK_WEIGHTS.ownerCanMint, "🚩 Owner can mint new supply");

      const ownerPct = gemsNumStrict(shield.ownerBalancePct);
      const ownerRetains =
        shield.ownerRetainsSupply === true ||
        (Number.isFinite(ownerPct) && ownerPct >= 5);
      if (ownerRetains)
        add(RISK_WEIGHTS.ownerRetainsSupply, "⚠️ Owner holds ≥5% supply");

      const sellTax = gemsNumStrict(shield.sellTax);
      if (Number.isFinite(sellTax) && sellTax > 10) {
        add(RISK_WEIGHTS.highSellTax, `🚩 Sell tax ${sellTax.toFixed(0)}%`);
      } else if (Number.isFinite(sellTax) && sellTax > 5) {
        add(RISK_WEIGHTS.midSellTax, `⚠️ Sell tax ${sellTax.toFixed(0)}%`);
      }

      const locked =
        shield.liquidityLocked === true || shield.lpLocked === true;
      const lockDays = gemsNumStrict(shield.lockDurationDays);
      // WP-02A Phase C: the "<24h" claim participates in this flag only
      // when the pair age is MEASURED. gem-v2 leaves analysis.ageH null
      // when the age is unknown; the baseline substituted 0 here, which
      // turned an unknown age into the fabricated conclusion
      // "unlocked on a <24h pair". When the age is unknown but the
      // liquidity is MEASURED unlocked, the flag keeps its weight and
      // states the uncertainty instead of the fabricated age claim.
      const ageKnown = analysis && Number.isFinite(analysis.ageH);
      const ageMeasured = ageKnown ? analysis.ageH : null;
      if (!locked && ageKnown && ageMeasured < 24) {
        add(
          RISK_WEIGHTS.liquidityUnlockedNew,
          "🚩 Liquidity unlocked on a <24h pair",
        );
      } else if (!locked && !ageKnown) {
        add(
          RISK_WEIGHTS.liquidityUnlockedNew,
          "🚩 Liquidity unlocked — pair age unverified",
        );
      } else if (Number.isFinite(lockDays) && lockDays > 0 && lockDays < 7) {
        add(
          RISK_WEIGHTS.liquidityShortLock,
          `⚠️ LP locked only ${Math.round(lockDays)}d`,
        );
      }

      if (
        Array.isArray(shield.notAssessed) &&
        shield.notAssessed.includes("simulation")
      ) {
        add(
          RISK_WEIGHTS.simulationUnavailable,
          "ℹ️ Sell simulation unavailable — verify manually",
        );
      }
    }

    let structurePresent = false;
    if (observation && observation.concentration) {
      const c = observation.concentration;
      // WP-02C F5: an UNKNOWN concentration is not a measured reading.
      // The observation is admitted through the canonical percent-domain
      // gate (numPercent0100 → W.numericIntegrity) — the same contract
      // the F4 provider adapters already enforce — and the observation's
      // own concentration status is respected: Number(null) === 0 and
      // Number("") === 0 no longer fabricate a measured "top 10 hold
      // 0.0%" reading, a structurePresent signal, or a PASS verdict from
      // unavailable measurements. A MEASURED zero keeps its meaning,
      // clean numeric strings stay in-domain, and empty/whitespace
      // strings, booleans, malformed values and out-of-domain values are
      // unknown — never clamped, never zero.
      const top10 =
        c.status === "unknown" ? null : gemsNumPercent0100(c.top10Pct);
      if (top10 !== null) {
        structurePresent = true;
        if (top10 >= 70) {
          add(
            RISK_WEIGHTS.concentrationExtreme,
            `🚩 Top 10 hold ${top10.toFixed(1)}%`,
          );
        } else if (top10 >= 50) {
          add(
            RISK_WEIGHTS.concentrationHigh,
            `⚠️ Top 10 hold ${top10.toFixed(1)}%`,
          );
        }
      }
    }

    if (
      analysis &&
      Number.isFinite(analysis.ageH) &&
      analysis.ageH < 6 &&
      Number.isFinite(analysis.h24) &&
      analysis.h24 > 100 &&
      structurePresent
    ) {
      // WP-02C F5: the sybil-pattern consumer admits through the same
      // canonical percent-domain gate — unknown never becomes a reading.
      const top10 = gemsNumPercent0100(observation.concentration.top10Pct);
      if (top10 !== null && top10 >= 40) {
        add(
          RISK_WEIGHTS.sybilPattern,
          "🚩 Young + concentrated + pumped — possible coordinated launch",
        );
      }
    }

    if (analysis && Number.isFinite(analysis.liq) && analysis.liq < 30000) {
      add(RISK_WEIGHTS.microLiquidity, "⚠️ Micro liquidity (<$30k)");
    }

    if (
      analysis &&
      Number.isFinite(analysis.ageH) &&
      analysis.ageH < 6 &&
      Number.isFinite(analysis.h24) &&
      analysis.h24 > 100 &&
      !flags.some((f) => f.text.startsWith("🚩 Young"))
    ) {
      add(
        RISK_WEIGHTS.newPairHighMomentum,
        "⚠️ <6h old with +100% 24h — dump setup risk",
      );
    }

    let graphPresent = false;
    if (graphReport && W.walletGraph) {
      graphPresent = true;
      const contrib = W.walletGraph.riskContribution(graphReport);
      if (contrib.weight > 0) {
        risk += contrib.weight;
        contrib.flags.forEach((t) =>
          flags.push({ weight: contrib.weight, text: t }),
        );
      }
    }

    let deployerPresent = false;
    let deployerAddr = null;
    if (shield && shield.creator && typeof shield.creator === "object") {
      const c = shield.creator;
      if (typeof c.address === "string" && c.address.trim()) {
        deployerAddr = c.address;
        const hist = getDeployerHistory(chainKey, deployerAddr);
        if (hist) {
          deployerPresent = true;
          if (hist.rugs >= 2) {
            add(
              RISK_WEIGHTS.deployerRugHistory,
              `🚩 Deployer linked to ${hist.rugs} prior high-risk launches`,
            );
          } else if (hist.tokens >= 5) {
            add(
              RISK_WEIGHTS.deployerSerialLauncher,
              `⚠️ Serial launcher — ${hist.tokens} tokens deployed`,
            );
          }
        }
      }
    }

    const capped = Math.max(0, Math.min(100, risk));
    const anySignal =
      shieldPresent || structurePresent || deployerPresent || graphPresent;

    let verdict;
    if (!anySignal) {
      verdict = VERDICT.UNKNOWN;
    } else if (capped >= 60) {
      verdict = VERDICT.DANGER;
    } else if (capped >= 25) {
      verdict = VERDICT.CAUTION;
    } else {
      verdict = VERDICT.PASS;
    }

    flags.sort((a, b) => b.weight - a.weight);

    return {
      risk: capped,
      flags,
      verdict,
      version: RISK_VERSION,
      deployerAddr,
      shieldPresent,
      structurePresent,
      deployerPresent,
      graphPresent,
    };
  }

  function riskBadge(assessment) {
    const v = (assessment && assessment.verdict) || VERDICT.UNKNOWN;
    const risk = assessment ? assessment.risk : null;
    const suffix = Number.isFinite(risk) ? ` · risk ${risk}` : "";
    return `<span class="tag risk-badge ${esc(v.cls)}" title="Composite risk ${esc(assessment?.version || "")}">${esc(v.label)}${esc(suffix)}</span>`;
  }

  function riskFlagsBlock(assessment) {
    if (!assessment || !assessment.flags.length) return "";
    const items = assessment.flags
      .slice(0, 5)
      .map((f) => `<li>${esc(f.text)}</li>`)
      .join("");
    return `<div class="kv-row"><span class="muted">Risk flags</span><span></span></div><ul class="tx-list risk-flags">${items}</ul>`;
  }

  function buildObservation(shield, pair, options) {
    if (!shield || !pair) return null;
    if (!W.marketStructure || typeof W.marketStructure.observe !== "function") {
      return null;
    }
    try {
      return W.marketStructure.observe(shield, pair, options);
    } catch (e) {
      console.warn(
        "[Gems] Market structure observation failed:",
        e && e.message,
      );
      return null;
    }
  }

  function marketStructureLine(observation) {
    if (!observation) return "";
    const c = observation.concentration;
    const l = observation.liquidity;
    const parts = [];
    if (c && c.status !== "unknown" && Number.isFinite(c.top10Pct)) {
      parts.push(`Top 10: ${c.top10Pct.toFixed(1)}% (${c.status})`);
    }
    if (l && l.status !== "unknown") {
      // WP-01C: an ambiguous upstream zero (quality "unverified") is
      // displayed as unverified, never as an established reading.
      const liqMetric = observation.metrics && observation.metrics.liquidityUsd;
      const unverified =
        liqMetric && liqMetric.quality === "unverified";
      parts.push(
        `LP: ${l.status}${unverified ? " (unverified)" : ""}`,
      );
    }
    if (!parts.length) return "";
    return `<div class="kv-row"><span class="muted">Structure</span><span>${esc(parts.join(" · "))}</span></div>`;
  }

  function fetchTrajectory(chainKey, address) {
    if (!W.observations || typeof W.observations.trajectory !== "function") {
      return null;
    }
    try {
      return W.observations.trajectory(chainKey, address);
    } catch (e) {
      console.warn("[Gems] Trajectory read failed:", e && e.message);
      return null;
    }
  }

  function trajectoryLine(trajectory) {
    if (!trajectory) return "";
    if (
      !W.marketStructure ||
      typeof W.marketStructure.summariseTrajectory !== "function"
    ) {
      return "";
    }
    let summary;
    try {
      summary = W.marketStructure.summariseTrajectory(trajectory);
    } catch (e) {
      console.warn("[Gems] Trajectory summarisation failed:", e && e.message);
      return "";
    }
    if (!summary) return "";
    return `<div class="kv-row"><span class="muted">Trajectory</span><span>${esc(summary)}</span></div>`;
  }

  function ownerLine(observation) {
    if (!observation) return "";
    if (
      !W.ownerAssociations ||
      typeof W.ownerAssociations.summarise !== "function"
    ) {
      return "";
    }
    let summary;
    try {
      summary = W.ownerAssociations.summarise(observation);
    } catch (e) {
      console.warn("[Gems] Owner summarisation failed:", e && e.message);
      return "";
    }
    if (!summary) return "";
    return `<div class="kv-row"><span class="muted">Owner</span><span>${esc(summary)}</span></div>`;
  }

  function deployerLine(observation) {
    if (!observation) return "";
    if (!W.deployerGraph || typeof W.deployerGraph.summarise !== "function") {
      return "";
    }
    let summary;
    try {
      summary = W.deployerGraph.summarise(observation);
    } catch (e) {
      console.warn("[Gems] Deployer summarisation failed:", e && e.message);
      return "";
    }
    if (!summary) return "";
    return `<div class="kv-row"><span class="muted">Deployer</span><span>${esc(summary)}</span></div>`;
  }

  function recordObservation(gem) {
    if (!W.observations || typeof W.observations.record !== "function")
      return false;
    if (!gem || !gem.pair || !gem.pair.baseToken) return false;

    const addr = gem.pair.baseToken.address;
    const chainKey = gem.pair.chainId;
    if (!addr || !chainKey) return false;

    const key = shieldCacheKey(addr, chainKey);
    const entry = key ? getCachedShieldEntry(key) : null;
    if (!entry || !entry.assessment) return false;
    const shield = entry.assessment;
    if (shield.error || shield.noData || shield.unsupported) return false;

    // WP-01C: the sample time is when the provider state was actually
    // obtained — the shield cache-entry time — never a fresh Date.now()
    // stamp on cached data. Cached data re-recorded with a fresh stamp
    // was the baseline mechanism that silently refreshed evidence age.
    const observation = buildObservation(shield, gem.pair, {
      now: entry.observedAt,
      assetId:
        gem.pair.identity && gem.pair.identity.assetId
          ? gem.pair.identity.assetId
          : null,
    });
    if (!observation) return false;
    if (observation.source === "unavailable") return false;
    // An observation without a valid sample time cannot enter the
    // time series — persistence is rejected rather than backfilled.
    if (!Number.isFinite(observation.observedAt)) return false;

    try {
      return W.observations.record(chainKey, addr, observation, {
        now: entry.observedAt,
      });
    } catch (e) {
      console.warn(
        "[Gems] Observation recording failed:",
        e && e.message,
      );
      return false;
    }
  }

  function observeOwner(gem) {
    if (
      !W.ownerAssociations ||
      typeof W.ownerAssociations.observe !== "function"
    )
      return null;
    if (!gem || !gem.pair || !gem.pair.baseToken) return null;

    const addr = gem.pair.baseToken.address;
    const chainKey = gem.pair.chainId;
    if (!addr || !chainKey) return null;

    const key = shieldCacheKey(addr, chainKey);
    const shield = key ? getCachedShield(key) : null;
    if (!shield) return null;
    if (shield.error || shield.noData || shield.unsupported) return null;

    const symbol =
      typeof gem.pair.baseToken.symbol === "string"
        ? gem.pair.baseToken.symbol
        : null;

    try {
      return W.ownerAssociations.observe(shield, chainKey, addr, symbol);
    } catch (e) {
      console.warn("[Gems] Owner observation failed:", e && e.message);
      return null;
    }
  }

  async function observeDeployer(gem) {
    if (!W.deployerGraph || typeof W.deployerGraph.observe !== "function")
      return null;
    if (!gem || !gem.pair || !gem.pair.baseToken) return null;

    const addr = gem.pair.baseToken.address;
    const chainKey = gem.pair.chainId;
    if (!addr || !chainKey) return null;

    const key = shieldCacheKey(addr, chainKey);
    const shield = key ? getCachedShield(key) : null;
    if (!shield) return null;
    if (shield.error || shield.noData || shield.unsupported) return null;

    const creator = shield.creator;
    if (!creator || typeof creator !== "object") return null;
    if (typeof creator.address !== "string" || !creator.address.trim())
      return null;

    const symbol =
      typeof gem.pair.baseToken.symbol === "string"
        ? gem.pair.baseToken.symbol
        : null;

    try {
      return await W.deployerGraph.observe(shield, chainKey, addr, symbol);
    } catch (e) {
      console.warn("[Gems] Deployer observation failed:", e && e.message);
      return null;
    }
  }

  async function enrichDeployerResults(
    candidates,
    concurrency = DEPLOYER_CONCURRENCY,
  ) {
    if (Date.now() < deployerBackoffUntil) {
      console.log(
        "[Gems] Deployer enrichment skipped — backoff active for " +
          Math.round((deployerBackoffUntil - Date.now()) / 1000) +
          "s",
      );
      return;
    }

    const queue = candidates.slice();
    if (!queue.length) return;
    const workers = [];
    const limit = Math.max(1, Math.min(concurrency, queue.length));
    let hardFailure = false;
    for (let i = 0; i < limit; i++) {
      workers.push(
        (async () => {
          while (queue.length) {
            const gem = queue.shift();
            if (!gem) break;
            try {
              const result = await observeDeployer(gem);
              if (result === null) {
                if (!hardFailure) {
                  hardFailure = true;
                  deployerBackoffUntil = Date.now() + DEPLOYER_BACKOFF_MS;
                  console.log(
                    "[Gems] Deployer enrichment suspended for 5 minutes (upstream failing)",
                  );
                }
                break;
              }
            } catch (e) {
              console.warn(
                "[Gems] Deployer enrichment failed:",
                e && e.message,
              );
            }
          }
        })(),
      );
    }
    await Promise.all(workers);
  }

  async function fetchDexScreener(url, opts = {}) {
    if (
      typeof url !== "string" ||
      !url.startsWith("https://api.dexscreener.com/")
    ) {
      throw new Error("Invalid DEX Screener URL");
    }
    // WP-02 Phase B: resilient fetch — bounded deterministic retry on
    // 5xx/429 (Retry-After honored, capped), per-origin concurrency cap
    // and circuit-breaker integration. An empty pair array from the
    // provider is CONFIRMED-EMPTY data (ok:true), never an error.
    // WP-02A Phase B: the response schema is enforced at the call site
    // (opts.schema) — a body that fails its provider schema is
    // classified "invalid" by provider-fetch, never "ok". Production
    // callers leave the injection points unset; tests pass fetchFn /
    // delayFn / backoffBaseMs / timeoutMs to exercise the real entry
    // point deterministically.
    if (!W.providerFetch || typeof W.providerFetch.fetchJson !== "function") {
      throw new Error("provider-fetch:module-missing");
    }
    const res = await W.providerFetch.fetchJson(url, {
      timeoutMs: Number.isFinite(opts.timeoutMs)
        ? opts.timeoutMs
        : FETCH_TIMEOUT_MS,
      attempts: Number.isInteger(opts.attempts) ? opts.attempts : 2,
      guardKey: "api.dexscreener.com",
      schema: typeof opts.schema === "string" ? opts.schema : null,
      isEmpty: (b) => Array.isArray(b) && b.length === 0,
      run: opts.run && typeof opts.run === "object" ? opts.run : null,
      fetchFn: typeof opts.fetchFn === "function" ? opts.fetchFn : undefined,
      delayFn: typeof opts.delayFn === "function" ? opts.delayFn : undefined,
      backoffBaseMs: Number.isFinite(opts.backoffBaseMs)
        ? opts.backoffBaseMs
        : undefined,
    });
    if (res.ok) return res.value;
    const detail =
      res.errors && res.errors.length ? res.errors.join(",") : res.kind;
    throw new Error(res.kind + ":" + detail);
  }

  function score(pair) {
    // WP-02 Phase C: honesty about missing observations. Every input is
    // MEASURED (finite number) or explicitly UNKNOWN (null). Unknown
    // inputs never borrow the zero-substituted branch of a measured
    // threshold — gem-v1 scored a MISSING liquidity as "micro liquidity
    // rug risk" (-20), a MISSING age as "brand new" (+5) and MISSING
    // momentum as the neutral +8 default; all three were fabricated
    // conclusions for absent data. Points for MEASURED inputs are
    // unchanged from gem-v1; skipped components are listed in dataGaps
    // and never silently scored as zero. A MEASURED zero (the provider
    // genuinely reported 0 liquidity) still carries its real evidence.
    const c = pair.priceChange || {};
    // Local strict parser (gem-v2): finite numbers and numeric strings
    // only; everything else is UNKNOWN (null) — never a zero
    // substitution. WP-02C F2 closure: null/undefined (the mapper shape
    // for an absent provider value) are EXPLICITLY UNKNOWN — the
    // previous inline `Number(v)` coerced Number(null) === 0 and turned
    // a missing liquidity into a measured zero with fabricated
    // "micro liquidity rug risk" evidence. The canonical strict parser
    // (W.numericIntegrity.parseFiniteNumber) is reused when present;
    // the fallback keeps the same contract without it.
    const toNum =
      W.numericIntegrity &&
      typeof W.numericIntegrity.parseFiniteNumber === "function"
        ? W.numericIntegrity.parseFiniteNumber
        : (v) => {
            if (v === null || v === undefined) return null;
            if (typeof v !== "number" && typeof v !== "string") return null;
            if (typeof v === "string" && v.trim() === "") return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
          };
    // WP-02A Phase C/E: a zero arriving from the frozen Worker's
    // discovery snapshot is a WORKER-NORMALIZED zero (the Worker
    // zero-fills missing liquidity with Number(x) || 0 upstream), not
    // a verified observation — it is a data gap and must not fabricate
    // the "micro liquidity rug risk" conclusion. A zero from a
    // provider-reported source keeps its legitimate meaning.
    const liqObj =
      pair.liquidity && typeof pair.liquidity === "object"
        ? pair.liquidity
        : null;
    const liqRaw = liqObj ? toNum(liqObj.usd) : null;
    const liqUnverifiedZero =
      liqRaw === 0 && liqObj && liqObj.provenance === "worker-normalized";
    const liq = liqUnverifiedZero ? null : liqRaw;
    const vol =
      pair.volume && typeof pair.volume === "object"
        ? toNum(pair.volume.h24)
        : null;
    const createdRaw = Number(pair.pairCreatedAt);
    // WP-02A Phase C: a FUTURE creation timestamp is provider nonsense
    // (an invalid observation), not a measured negative age — it must
    // not fabricate the "brand new" bonus. The age stays unknown and
    // the gap is recorded.
    const ageH =
      Number.isFinite(createdRaw) && createdRaw > 0 && createdRaw <= Date.now()
        ? (Date.now() - createdRaw) / 36e5
        : null;
    const h1 = toNum(c.h1);
    const h6 = toNum(c.h6);
    const h24 = toNum(c.h24);
    const dataGaps = [];

    let s = 0;
    const reasons = [];

    // ── Liquidity (measured only) ──
    if (liq !== null) {
      if (liq >= 100e3 && liq <= 10e6) {
        s += 25;
        reasons.push("Healthy liquidity ($" + kfmt(liq) + ")");
      } else if (liq >= 30e3) {
        s += 12;
        reasons.push("Liquidity on the thin side");
      } else {
        s -= 20;
        reasons.push("⚠️ Micro liquidity — rug risk");
      }
    } else {
      dataGaps.push("liquidity");
      if (liqUnverifiedZero) dataGaps.push("liquidity:worker-normalized-zero");
      reasons.push("Liquidity unavailable — not scored");
    }

    // ── Volume-to-liquidity ratio (measured only) ──
    if (liq !== null && vol !== null) {
      const vl = liq ? vol / liq : 0;
      if (vl >= 1 && vl <= 30) {
        s += 20;
        reasons.push("Real interest — volume " + vl.toFixed(1) + "× liquidity");
      } else if (vl > 30) {
        s += 5;
        reasons.push("⚠️ Volume looks washed");
      } else {
        reasons.push("Low trading interest so far");
      }
    } else {
      dataGaps.push(liq === null ? "volume-ratio:liquidity-unmeasured" : "volume");
      reasons.push("Volume/liquidity ratio unavailable — not scored");
    }

    // ── Momentum (measured semantics preserved) ──
    if (h24 !== null) {
      if (h6 !== null && h24 > 20 && h6 > 0) {
        s += 20;
        reasons.push("Strong momentum +" + h24.toFixed(0) + "% 24h");
      } else if (h24 < -30) {
        s -= 15;
        reasons.push("Dumping hard " + h24.toFixed(0) + "% 24h");
      } else {
        s += 8;
        if (h6 === null) dataGaps.push("h6");
      }
    } else {
      dataGaps.push("momentum-h24");
      reasons.push("Momentum unavailable — not scored");
    }

    // ── Age (measured only) ──
    if (ageH !== null) {
      if (ageH >= 6 && ageH <= 336) {
        s += 20;
        reasons.push("Age " + ageText(ageH) + " — past infancy, still early");
      } else if (ageH < 6) {
        s += 5;
        reasons.push("⚠️ Brand new (<6h) — extreme risk");
      } else {
        s += 10;
      }
    } else {
      dataGaps.push("age");
      reasons.push("Age unavailable — not scored");
    }

    // ── Buyers stepping in (h1 & h6 both measured) ──
    if (h1 !== null && h6 !== null && h1 > 0 && h6 > 0) {
      s += 15;
      reasons.push("Buyers stepping in (1h & 6h green)");
    }

    s = Math.max(0, Math.min(100, s));

    const verdict =
      s >= 70
        ? ["🌱 Strong opportunity signals", "strong-opportunity"]
        : s >= 50
          ? ["🔥 Emerging opportunity", "emerging-opportunity"]
          : s >= 30
            ? ["⚠️ Speculative / mixed", "speculative"]
            : ["🚩 Weak opportunity signals", "weak-opportunity"];

    const opportunity =
      W.memeOpportunity && typeof W.memeOpportunity.analyze === "function"
        ? W.memeOpportunity.analyze(pair)
        : null;

    return {
      // WP-02C F1: the frozen engine honestly returns a null
      // opportunityScore for unscoreable evidence. The engine score
      // applies only when it is FINITE; otherwise the honest gem-v2
      // heuristic score stands. Assigning the null verbatim made the
      // min-score render filter drop the candidate entirely,
      // contradicting the Phase D contract ("incomplete candidates
      // stay visible … provisional marker"). No weight, threshold or
      // methodology input is changed.
      score:
        opportunity && Number.isFinite(opportunity.opportunityScore)
          ? opportunity.opportunityScore
          : s,
      reasons,
      verdict,
      liq,
      vol,
      ageH,
      h1,
      h6,
      h24,
      dataGaps,
      scoreVersion:
        opportunity && Number.isFinite(opportunity.opportunityScore)
          ? opportunity.methodologyVersion
          : SCORE_VERSION,
      opportunity,
    };
  }

  // ── WP-02B Phase D: evidence-completeness eligibility ──────────────
  // The measured heuristic score (above) and evidence completeness are
  // SEPARATE concepts. A missing risk-critical measurement never adds
  // or subtracts score points (gem-v2), but it also must not let a
  // candidate enter the ACTIONABLE recommendation tier: an alert or a
  // user-facing recommendation is an assertion the evidence must be
  // complete enough to support. Candidates with critical gaps stay
  // visible for inspection, carry the explicit dataGaps record and are
  // rendered with a provisional marker — they are simply not promoted
  // to actionable recommendations.
  // Critical axes = the ones whose absence gem-v1 used to fabricate a
  // conclusion from (liquidity, age, momentum-h24). The
  // liquidity:worker-normalized-zero gap always co-occurs with the
  // plain "liquidity" gap and is therefore covered by it.
  const CRITICAL_EVIDENCE_GAPS = ["liquidity", "age", "momentum-h24"];

  function hasCriticalEvidenceGap(analysis) {
    const gaps =
      analysis && Array.isArray(analysis.dataGaps) ? analysis.dataGaps : [];
    return gaps.some((gp) => CRITICAL_EVIDENCE_GAPS.indexOf(gp) !== -1);
  }

  // ── WP-02C F6: the actionable-recommendation eligibility authority ──
  // One explicit decision for every consumer that promotes a discovery
  // candidate into something the user could act on: the user-facing
  // discovery notification, the Telegram message, the automatic thesis
  // and the track-record entry (all four sit behind the single
  // notification gate in the scan loop).
  //
  // Receipted finding F6: the previous gate relied on
  //   !isDanger && !hasCriticalEvidenceGap(analysis)
  // which reads as "not PROVEN dangerous" — an UNKNOWN verdict (no
  // security evidence at all), a missing risk object or a malformed one
  // all passed the notification gate. The product contract
  // (docs/product-boundary.md §2.6: "unknown ≠ safe") and the WP-02
  // unknown-≠-zero contract require the opposite reading: a
  // recommendation is an assertion, and missing/unavailable/UNKNOWN
  // evidence cannot support it.
  //
  // The decision considers, in order:
  //   1. Risk-verdict validity — a well-formed verdict of "pass" or
  //      "caution" from the current risk methodology is required.
  //      missing / malformed / UNKNOWN never qualify; DANGER never
  //      qualifies (unchanged from the previous gate).
  //   2. Methodology currency — the assessment must carry the current
  //      RISK_VERSION; a stale-methodology verdict is not actionable
  //      evidence.
  //   3. Risk-evidence completeness — the score-critical market axes
  //      (liquidity, age, h24 momentum) must be measured
  //      (hasCriticalEvidenceGap, the WP-02B Phase D contract).
  //   4. Provider-assessment availability — at least one evidence
  //      source must actually have been present when the verdict was
  //      computed (shield/structure/deployer/graph). Explicit here so
  //      the contract is auditable; a non-UNKNOWN verdict implies it.
  //   5. Temporal validity — the verdict must have been computed
  //      against non-expired evidence during a live scan evaluation.
  //      This is enforced structurally by the pipeline: the gate only
  //      ever sees candidates whose shield evidence came from
  //      getCachedShield (TTL-enforced, stale entries dropped) and
  //      whose risk was computed inside the current scan; the version
  //      pin in (2) is the explicit currency check the eligibility
  //      function itself can make.
  //   6. The existing score threshold (≥ 70, unchanged — frozen
  //      configuration per docs/product-boundary.md §3).
  //   7. Smart-money convergence where the consuming gate requires it
  //      (the notification tier keeps the convergence requirement; the
  //      Phase 4 research persistence does NOT — its pre-registered
  //      §Control cohort requires non-converged records, so research
  //      persistence keeps its own observation gate and its records
  //      stay labeled, non-actionable observation data).
  //
  // CAUTION policy (reviewed against the authoritative product
  // contract): a CAUTION verdict is a valid intermediate assessment —
  // it qualifies for the actionable tier exactly like PASS when every
  // other condition holds. This preserves the intended semantics; only
  // DANGER and non-valid/UNKNOWN verdicts are excluded.
  function isActionableRecommendation(gem, options) {
    const opts = options || {};
    const analysis = gem && gem.analysis;
    const risk = gem && gem.risk;

    // 1. Risk-verdict validity.
    const verdictKey = risk && risk.verdict ? risk.verdict.key : null;
    if (verdictKey !== "pass" && verdictKey !== "caution") return false;

    // 2. Methodology currency (temporal validity: current methodology).
    if (risk.version !== RISK_VERSION) return false;

    // 3. Risk-evidence completeness.
    if (hasCriticalEvidenceGap(analysis)) return false;

    // 4. Provider-assessment availability (explicit audit point).
    if (
      !risk.shieldPresent &&
      !risk.structurePresent &&
      !risk.deployerPresent &&
      !risk.graphPresent
    ) {
      return false;
    }

    // 5. Temporal validity is enforced structurally (TTL-enforced
    //    evidence cache + live-scan-only application; see above).

    // 6. The existing scoring threshold (frozen ≥ 70), parsed through
    //    the canonical strict parser — a missing/malformed score is
    //    unknown and never qualifies.
    const score = analysis ? gemsNumStrict(analysis.score) : null;
    if (score === null || score < 70) return false;

    // 7. Smart-money convergence where the consuming gate requires it.
    if (opts.requireSmartMoneyConvergence) {
      const signal = gem.smartMoneySignal;
      if (!signal || signal.hasConvergence !== true) return false;
    }

    return true;
  }

  // ── WP-02C F7: the shared deterministic ranking comparator ──────
  // Both ranking sites (the pre-cutoff sort over all scored candidates
  // and the final post-enrichment ranking) previously relied on the
  // bare `b.analysis.score - a.analysis.score`. Array#sort is stable,
  // so EQUAL scores preserved the INPUT order — and the input order of
  // a discovery scan is provider-response order, not a canonical one.
  // With more equal-score candidates than the top-24 enrichment
  // cutoff, WHICH candidates were selected (their Shield enrichment
  // assignments, budget consumption, notification eligibility and
  // persisted records) depended on that arbitrary order.
  //
  // The comparator makes the entire ranking deterministic:
  //   1. measured score, descending (semantics unchanged);
  //   2. a missing/malformed score is UNKNOWN — explicitly unranked,
  //      sorted LAST (the established honesty contract; never read as
  //      0);
  //   3. ties broken by the CHAIN-AWARE canonical asset identity
  //      (pair.identity.assetId — the CAIP-namespace form built by
  //      js/intelligence/asset-identity.js, which canonicalizes EVM
  //      hex case-insensitively per chain and PRESERVES Solana base58
  //      case), falling back to the same chain-aware cache-key
  //      normalization. Case-sensitive asset identifiers are never
  //      globally lowercased.
  function canonicalRankIdentity(gem) {
    const pair = gem && gem.pair;
    if (
      pair &&
      pair.identity &&
      typeof pair.identity.assetId === "string" &&
      pair.identity.assetId
    ) {
      return pair.identity.assetId;
    }
    const addr = pair && pair.baseToken ? pair.baseToken.address : "";
    const chainKey = pair ? pair.chainId : "";
    const key = shieldCacheKey(addr, chainKey);
    if (key) return key;
    return String(chainKey) + ":" + String(addr);
  }

  function compareRankedCandidates(a, b) {
    const sa = a && a.analysis ? gemsNumStrict(a.analysis.score) : null;
    const sb = b && b.analysis ? gemsNumStrict(b.analysis.score) : null;
    if (sa === null && sb === null) {
      const ia = canonicalRankIdentity(a);
      const ib = canonicalRankIdentity(b);
      if (ia === ib) return 0;
      return ia < ib ? -1 : 1;
    }
    if (sa === null) return 1; // missing/unknown score: explicitly last
    if (sb === null) return -1;
    if (sa !== sb) return sb - sa;
    const ia = canonicalRankIdentity(a);
    const ib = canonicalRankIdentity(b);
    if (ia === ib) return 0;
    return ia < ib ? -1 : 1;
  }

  let auto = false;
  let timer = null;
  let seen = newMap();
  let shieldCache = newMap();
  // WP-02A Phase D: the frozen metrics receipt of the most recent scan
  // execution (success or failure). Read via W.gems.lastRunMetrics().
  let lastRunReceipt = null;

  function getCachedShield(key) {
    const entry = shieldCache[key];
    if (!entry) return null;
    if (Date.now() - entry.observedAt > SHIELD_CACHE_TTL) {
      delete shieldCache[key];
      return null;
    }
    return entry.assessment;
  }

  // WP-01C: cache entries carry the time the assessment was actually
  // obtained. Callers that must not refresh evidence age (e.g. the
  // observation recorder) use the ENTRY time, not the wall clock.
  function getCachedShieldEntry(key) {
    const entry = shieldCache[key];
    if (!entry) return null;
    if (Date.now() - entry.observedAt > SHIELD_CACHE_TTL) {
      delete shieldCache[key];
      return null;
    }
    return { assessment: entry.assessment, observedAt: entry.observedAt };
  }

  function setCachedShield(key, assessment) {
    shieldCache[key] = { assessment, observedAt: Date.now() };
  }

  async function checkShield(addr, chainKey, identity = {}, run = null) {
    const key = shieldCacheKey(addr, chainKey);
    if (!key) return { error: true, message: "Invalid address or chain" };

    const cached = getCachedShield(key);
    if (cached) {
      // WP-01C: preserve the ORIGINAL sample time of the cached
      // assessment — a cache hit must not refresh evidence age.
      const entry = getCachedShieldEntry(key);
      W.shield?.rememberEvidence?.(
        {
          ...identity,
          address: addr,
          chain: chainKey,
          observedAt: entry ? entry.observedAt : undefined,
        },
        cached,
      );
      return cached;
    }

    if (!W.shield || !W.shield.CHAINS || !W.shield.CHAINS[chainKey]) {
      if (W.securityAdapters) {
        try {
          const ext = await W.securityAdapters.assess(chainKey, addr, {
            merge: true,
            run,
          });
          const result = ext.ok ? { ...ext, external: true } : { noData: true };
          setCachedShield(key, result);
          return result;
        } catch (e) {
          const result = { error: true, message: e.message };
          setCachedShield(key, result);
          return result;
        }
      }
      const result = { unsupported: true };
      setCachedShield(key, result);
      return result;
    }

    try {
      const assessment = await W.shield.check(addr, chainKey, {
        // WP-02C F4 part 2: the Shield transport hops record their
        // measured attempt/timeout/retry/outcome counters on THIS scan's
        // run receipt (per-provider keys), keeping concurrent scans
        // isolated. No fabricated metrics when no run is threaded.
        run: run || null,
      });
      let result = assessment ? { ...assessment, ok: true } : { noData: true };

      const thin =
        !result ||
        result.noData ||
        (result.honeypot === undefined && result.ownerCanMint === undefined);

      if (thin && W.securityAdapters) {
        try {
          const ext = await W.securityAdapters.assess(chainKey, addr, {
            merge: true,
            run,
          });
          if (ext.ok) result = { ...result, ...ext, mergedExternal: true };
        } catch {
          /* non-fatal: internal result still used */
        }
      }

      setCachedShield(key, result);
      W.shield?.rememberEvidence?.(
        {
          ...identity,
          address: addr,
          chain: chainKey,
          observedAt: Date.now(),
        },
        result,
      );
      return result;
    } catch (e) {
      const result = { error: true, message: e.message };
      setCachedShield(key, result);
      return result;
    }
  }

  async function enrichShieldResults(
    candidates,
    concurrency = SHIELD_CONCURRENCY,
    run = null,
  ) {
    const queue = candidates.slice();
    if (!queue.length) return;
    const workers = [];
    const limit = Math.max(1, Math.min(concurrency, queue.length));
    for (let i = 0; i < limit; i++) {
      workers.push(
        (async () => {
          while (queue.length) {
            const gem = queue.shift();
            if (!gem) break;
            try {
              await checkShield(
                gem.pair.baseToken.address,
                gem.pair.chainId,
                {
                  symbol: gem.pair.baseToken.symbol,
                  name: gem.pair.baseToken.name,
                },
                run,
              );
            } catch (e) {
              console.warn("[Gems] Shield enrichment failed:", e && e.message);
            }
          }
        })(),
      );
    }
    await Promise.all(workers);
  }

  function shieldSummary(s) {
    if (!s) return "🛡️ Shield: not checked";
    if (s.unsupported) return "🛡️ Shield: not available for this chain";
    if (s.error) return "🛡️ Shield: check failed — verify manually";
    if (s.noData) return "🛡️ Shield: no security data found";
    const level = s.riskLevel && s.riskLevel[0] ? s.riskLevel[0] : "—";
    const score = Number.isFinite(s.riskScore) ? s.riskScore : "—";
    const version = typeof s.scoreVersion === "string" ? s.scoreVersion : null;
    const external = s.external || s.mergedExternal ? " · ext" : "";
    return version
      ? `🛡️ Shield: ${level} (${score}/100 identified-risk score, ${version}${external})`
      : `🛡️ Shield: ${level} (${score}/100 identified-risk score${external})`;
  }

  // ── Phase 5 helper ─────────────────────────────────────────────
  function _safeJoinArray(v, sep = "\n") {
    if (v == null) return "";
    if (typeof v === "string") return v.trim();
    if (Array.isArray(v)) {
      return v
        .filter((x) => x != null)
        .map((x) => String(x).trim())
        .filter(Boolean)
        .join(sep);
    }
    return String(v).trim();
  }

  // ── Phase 5: Reasoning Layer wiring ───────────────────────────
  function autoCreateThesis(gem, addr, shield, assessment) {
    if (!W.theses) return;
    if (!gem || !gem.pair || !gem.pair.baseToken) return;

    const chain = gem.pair.chainId;
    const sourceRef = { type: "gem", addr, chain };
    if (W.theses.findBySourceRef && W.theses.findBySourceRef(sourceRef)) return;

    const symbol = gem.pair.baseToken.symbol || "unknown";
    const asset = `$${symbol} (${chain})`;

    const scoreNum =
      gem.analysis && Number.isFinite(gem.analysis.score)
        ? gem.analysis.score
        : null;

    let statement =
      scoreNum != null
        ? `Gem Agent alert — score ${scoreNum}.`
        : "Gem Agent alert — score unavailable.";
    let reasons = _safeJoinArray(gem.analysis && gem.analysis.reasons, "; ");
    let signals = shieldSummary(shield);
    let invalidation = "Shield verdict turns high-risk or liquidity is pulled.";

    if (
      W.evidenceSynthesizer &&
      typeof W.evidenceSynthesizer.synthesize === "function"
    ) {
      let report = null;
      try {
        report = W.evidenceSynthesizer.synthesize(gem);
      } catch (e) {
        console.warn("[Gems] evidenceSynthesizer failed:", e && e.message);
        report = null;
      }

      if (report && typeof report === "object") {
        const synthStatement =
          (typeof report.finalStatement === "string" &&
            report.finalStatement.trim()) ||
          (typeof report.finalVerdict === "string" &&
            report.finalVerdict.trim()) ||
          (typeof report.statement === "string" && report.statement.trim()) ||
          "";
        if (synthStatement) statement = synthStatement;

        const narrativeText = _safeJoinArray(report.narrative, " ");
        if (narrativeText) reasons = narrativeText;

        const signalParts = [
          _safeJoinArray(report.signals, "\n"),
          _safeJoinArray(report.risks, "\n"),
        ].filter(Boolean);
        if (signalParts.length) signals = signalParts.join("\n");

        const invText = _safeJoinArray(report.invalidation, "\n");
        if (invText) invalidation = invText;
      }
    }

    W.theses.create({
      asset,
      statement,
      reasons,
      signals,
      invalidation,
      horizon: "Short-term",
      sourceRef,
    });
  }

  function resolveWorkerBase() {
    if (
      W.config &&
      typeof W.config.workerBase === "string" &&
      W.config.workerBase
    ) {
      return W.config.workerBase;
    }
    if (typeof W.workerBase === "string" && W.workerBase) return W.workerBase;
    return "https://weaver-proxy.ibis01-weaver.workers.dev";
  }

  // ── Worker snapshot ingestion (WP-01B/WP-01C, 2026-12-15) ──────
  // Pure mapper: one discovery-v3 snapshot token → scan pair shape.
  // HONESTY CONTRACT: a field the snapshot does not carry is passed
  // through as null, never as a fabricated default. The frozen
  // meme-opportunity-v1 scorer treats null inputs as unknown
  // (INSUFFICIENT_DATA paths); the removed zero-fills and the
  // fabricated "pair created 12h ago" default previously CHANGED
  // scores (baseline demonstration on fdb85c82: zero-filled
  // ingestion scored 62 where honest nulls score 75).
  // WP-01A: no chain substitution — a token without a chainId has
  // no identity and is skipped rather than defaulted to ethereum.
  function mapWorkerSnapshotToken(t) {
    if (!t || typeof t !== "object") return null;
    if (typeof t.address !== "string" || !t.address) return null;
    if (typeof t.chainId !== "string" || !t.chainId) return null;
    const N = W.numericIntegrity || null;
    const A = W.assetIdentity || null;
    const chainId = t.chainId;
    const pc = t.priceChange || {};
    // WP-01C (C.4): the Worker discovery payload produces `liquidity`
    // with `Number(x) || 0`, so a MISSING provider liquidity arrives
    // here as numeric zero. The browser cannot reconstruct the
    // original provider value, so a zero from this payload is marked
    // provenance "worker-normalized" and the admission layer keeps it
    // distinguishable (quality "unverified") instead of letting it
    // masquerade as a genuine observed zero. Any other value — or a
    // zero from a provider-reported source — parses normally. The
    // upstream repair (stop zero-filling in the Worker) is WP-02.
    const liquidityRaw = t.liquidity;
    const liquidityAmbiguousZero =
      liquidityRaw === 0 || liquidityRaw === "0";
    const liquidityProvenance = liquidityAmbiguousZero
      ? "worker-normalized"
      : "provider-reported";

    // Canonical identity at the ingestion boundary (additive field;
    // existing consumers keep reading the raw pair shape).
    const identity = A
      ? A.createAssetIdentity({
          chainId,
          address: t.address,
          symbol: t.symbol || null,
        })
      : null;

    const pair = {
      chainId,
      pairAddress:
        typeof t.pairAddress === "string" && t.pairAddress
          ? t.pairAddress
          : "unknown",
      url: `https://dexscreener.com/${chainId}/${t.address}`,
      priceUsd: N ? N.parsePositiveNumber(t.priceUsd) : t.priceUsd,
      liquidity: {
        usd: N ? N.parseNonNegativeNumber(liquidityRaw) : liquidityRaw,
        provenance: liquidityProvenance,
      },
      baseToken: {
        address: t.address,
        symbol: t.symbol,
        name: t.symbol,
      },
      // Missing/invalid creation time stays null — the fabricated
      // "pair created 12h ago" default is removed (WP-01B).
      pairCreatedAt: N ? N.parseTimestampMs(t.pairCreatedAt) : t.pairCreatedAt,
      // Missing volume/price observations stay null — no zero-fill.
      volume: { h24: N ? N.parseNonNegativeNumber(t.volume24h) : t.volume24h },
      priceChange: {
        h1: N ? N.parseSignedNumber(pc.h1) : pc.h1,
        h6: N ? N.parseSignedNumber(pc.h6) : pc.h6,
        h24: N ? N.parseSignedNumber(pc.h24) : pc.h24,
      },
      discoverySources:
        Array.isArray(t.sources) && t.sources.length
          ? t.sources
          : ["worker-snapshot"],
    };
    if (identity) pair.identity = identity;

    return pair;
  }

  async function persistMemeAlert(gem) {
    const workerBase = resolveWorkerBase();
    if (!workerBase) return;
    const assessment = gem && gem.analysis && gem.analysis.opportunity;
    if (!assessment) return;

    const addr = gem.pair && gem.pair.baseToken && gem.pair.baseToken.address;
    const chain = gem.pair && gem.pair.chainId;
    if (typeof addr !== "string" || !addr || !chain) return;

    // WP-02C F5: the record boundary parses through the canonical strict
    // parser — an UNKNOWN price/liquidity is null (the record is skipped
    // without a usable price), never a fabricated zero. Behavior is
    // unchanged for every production-reachable input (the completeness
    // gate above already blocks persistence without measured liquidity);
    // malformed/boolean-typed values that Number() silently coerced are
    // now unknown.
    const priceUsd = gemsNumStrict(gem.pair.priceUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      console.warn(
        "[Gems] Skipping alert persistence: no usable priceUsd for",
        chain,
        addr,
      );
      return;
    }

    const liqObj = gem.pair && gem.pair.liquidity;
    // WP-02A Phase E containment: a worker-normalized zero is NOT a
    // measured liquidity — persisting it as liquidityUsd 0 would write
    // a fabricated reading into the alert evidence record. It is sent
    // as null (unknown) instead.
    const liquidityUnverifiedZero =
      liqObj &&
      gemsNumStrict(liqObj.usd) === 0 &&
      liqObj.provenance === "worker-normalized";
    const liquidityUsd = liquidityUnverifiedZero
      ? NaN
      : gemsNumStrict(liqObj ? liqObj.usd : null);

    // Phase 4 — cohort marker for the pre-registered §Control comparison.
    // Treatment = smart-money convergence observed at alert time.
    // Control   = alert persisted without convergence.
    // This field is what allows the Mann-Whitney U comparison to split
    // observations into treatment/control from the KV record alone,
    // without retroactively re-running smart-money evaluation against
    // historical state (which would not be reproducible).
    const hasConvergence =
      gem.smartMoneySignal && gem.smartMoneySignal.hasConvergence === true;
    const cohort = hasConvergence ? "treatment" : "control";

    const payload = {
      assessment: Object.assign({}, assessment, {
        observedAtMs: Date.now(),
        identity: { chain, tokenAddress: addr },
        cohort,
        // WP-02C F6: the research record explicitly carries the risk
        // verdict observed at record time. This record is a
        // NON-ACTIONABLE research observation for the pre-registered
        // §Control comparison (its cohort split must not be altered),
        // so verdict validity is deliberately NOT a persistence
        // criterion here — the label is what makes an unverified
        // observation distinguishable in the corpus, and the
        // actionable tier (isActionableRecommendation) is the only
        // path that promotes a candidate into a user-facing
        // recommendation.
        riskVerdict:
          gem.risk && gem.risk.verdict ? gem.risk.verdict.key : null,
      }),
      market: {
        priceUsd,
        liquidityUsd: Number.isFinite(liquidityUsd) ? liquidityUsd : null,
        observedAt: new Date().toISOString(),
      },
      pairAddress: gem.pair.pairAddress || null,
      symbol: (gem.pair.baseToken && gem.pair.baseToken.symbol) || null,
    };

    await fetch(workerBase.replace(/\/$/, "") + "/meme/alert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  }

  async function scan(view) {
    if (!view) return;
    const body = view.querySelector("#g-body");
    if (!body) return;
    await _scanImpl(view, body);
  }

  async function _scanImpl(view, body) {
    body.innerHTML = W.ui.spinner();

    // ── WP-02A Phase D: one metrics run per scan execution ───────
    // Measured values are recorded as they happen; the receipt is
    // frozen at the end of the scan (success or failure) and exposed
    // via W.gems.lastRunMetrics(). Nothing is fabricated: a metric
    // that was never measured is absent from the receipt (never 0),
    // and repeated scans never share state, so one run cannot
    // contaminate another's metrics.
    const run =
      W.runMetrics && typeof W.runMetrics.createRun === "function"
        ? W.runMetrics.createRun("gems-scan")
        : null;
    let discoveredPairs = [];
    let addresses = [];
    let candidates = [];
    let providerAnswered = 0;
    let providerOutages = 0;

    // Per-provider outcome classification for the run receipt (Phase
    // D). The delegation entry points throw Error("<kind>:<detail>")
    // on failure, so the kind is recovered from the message prefix.
    const kindFromError = (e) => {
      const k = String((e && e.message) || "").split(":")[0];
      return k === "invalid" || k === "unavailable" ? k : "unavailable";
    };
    const recordOutcome = (name, kind) => {
      if (run) run.count("scan:provider:" + name + ":" + kind, 1);
    };
    const providerAttempt = async (name, isEmptyFn, fn) => {
      try {
        const value = await fn();
        providerAnswered += 1;
        recordOutcome(
          name,
          isEmptyFn && isEmptyFn(value) ? "confirmed-empty" : "ok",
        );
        return { answered: true, value };
      } catch (e) {
        providerOutages += 1;
        recordOutcome(name, kindFromError(e));
        return { answered: false, error: e };
      }
    };

    try {
      let map = newMap();
      let loadedFromWorker = false;

      const minScore = parseFloat(view.querySelector("#g-min")?.value) || 0;
      const chainFilter = view.querySelector("#g-chain")?.value || "";
      const hideRisk = view.querySelector("#g-hide-risk")?.checked || false;
      const onlyPass = view.querySelector("#g-only-pass")?.checked || false;
      const workerBase = resolveWorkerBase();

      if (workerBase) {
        // WP-02A Phase B: the Worker snapshot is a discovery-provider
        // request and now flows through the same resilient boundary as
        // every other provider (per-attempt timeout, bounded retries,
        // four-outcome classification, response schema, run metrics).
        // A snapshot whose tokens fail their identity schema is
        // "invalid" and the scan falls back to the live path exactly
        // as the baseline did on transport failures — the fallback is
        // now measured instead of silent.
        try {
          if (
            !W.providerFetch ||
            typeof W.providerFetch.fetchJson !== "function"
          ) {
            throw new Error("provider-fetch:module-missing");
          }
          const snap = await W.providerFetch.fetchJson(
            workerBase.replace(/\/$/, "") + "/discovery/snapshot",
            {
              timeoutMs: FETCH_TIMEOUT_MS,
              attempts: 2,
              schema: "discoverySnapshot",
              isEmpty: (b) =>
                b && Array.isArray(b.tokens) && b.tokens.length === 0,
              run,
            },
          );
          recordOutcome("worker-snapshot", snap.kind);
          if (!snap.ok) {
            providerOutages += 1;
            console.warn(
              "[Gems] Worker snapshot " +
                snap.kind +
                ", falling back to live scan",
            );
          } else {
            providerAnswered += 1;
            const snapData = snap.value;

            const meta = snapData._meta;
            if (meta && Number.isFinite(meta.staleAfter)) {
              if (Date.now() > meta.staleAfter) {
                const ageMins = Math.round(
                  (Date.now() - meta.generatedAt) / 60000,
                );
                W.ui.toast(
                  `Data is ${ageMins}m old. Background scan may be delayed.`,
                  "warn",
                );
              }
            }

            if (snapData.tokens && snapData.tokens.length > 0) {
              console.log(
                `[Gems] Loaded ${snapData.tokens.length} tokens from Worker snapshot` +
                  (snapData._meta &&
                  snapData._meta.methodologyVersion === "discovery-v3"
                    ? " (v3 multi-source)"
                    : ""),
              );

              let snapshotRejected = 0;
              discoveredPairs = snapData.tokens
                .map((t) => {
                  const pair = mapWorkerSnapshotToken(t);
                  if (!pair) {
                    snapshotRejected += 1;
                    return null;
                  }

                  if (t.security) {
                    const key = shieldCacheKey(t.address, t.chainId);
                    if (key) {
                      const assessment = W.shield.assessEvmRisk(t.security);
                      assessment.ok = true;
                      setCachedShield(key, assessment);
                    }
                  }
                  addresses.push(t.address);
                  return pair;
                })
                .filter(Boolean);
              if (run) {
                run.count("scan:snapshot-tokens", snapData.tokens.length);
                if (snapshotRejected)
                  run.count("scan:snapshot-tokens-rejected", snapshotRejected);
              }
              loadedFromWorker = true;
            }
          }
        } catch (e) {
          providerOutages += 1;
          recordOutcome("worker-snapshot", kindFromError(e));
          console.warn(
            "[Gems] Worker snapshot failed, falling back to live scan:",
            e.message,
          );
        }
      }

      if (!loadedFromWorker) {
        // WP-02A Phase B: every live discovery provider is requested
        // through the resilient boundary WITH its response schema, and
        // every outcome (ok / confirmed-empty / invalid / unavailable)
        // is recorded on the run receipt. A provider that answered with
        // an explicitly empty payload is CONFIRMED-EMPTY data — never
        // laundered into a failure, never substituted with zero.
        const boosts = await providerAttempt(
          "dex-boosts",
          (b) => Array.isArray(b) && b.length === 0,
          () =>
            fetchDexScreener(DEXSCREENER_API + "/token-boosts/latest/v1", {
              schema: "dexBoosts",
              run,
            }),
        );
        const profiles = await providerAttempt(
          "dex-profiles",
          (b) => Array.isArray(b) && b.length === 0,
          () =>
            fetchDexScreener(DEXSCREENER_API + "/token-profiles/latest/v1", {
              schema: "dexBoosts",
              run,
            }),
        );
        const trending = await providerAttempt(
          "coinpaprika-trending",
          (b) => b && Array.isArray(b.coins) && b.coins.length === 0,
          () =>
            W.api && typeof W.api.trending === "function"
              ? W.api.trending()
              : Promise.reject(new Error("unavailable:trending-provider-absent")),
        );

        if (boosts.answered && boosts.value) {
          boosts.value.forEach((b) => {
            if (b && b.tokenAddress) {
              map[b.tokenAddress] = map[b.tokenAddress] || {
                boosts: b.totalBoosts || 1,
                sources: new Set(),
              };
              map[b.tokenAddress].sources.add("dex-boosts");
            }
          });
        }
        if (profiles.answered && profiles.value) {
          profiles.value.forEach((p) => {
            if (p && p.tokenAddress) {
              map[p.tokenAddress] = map[p.tokenAddress] || {
                boosts: 0,
                sources: new Set(),
              };
              map[p.tokenAddress].sources.add("dex-profiles");
            }
          });
        }

        const trendingCoins =
          trending.answered &&
          Array.isArray(trending.value?.coins)
            ? trending.value.coins.slice(0, 8)
            : [];
        const trendingSearches = await Promise.all(
          trendingCoins
            .map((coin) =>
              String(
                coin?.item?.symbol || coin?.symbol || coin?.name || "",
              ).trim(),
            )
            .filter(Boolean)
            .map((symbol) =>
              providerAttempt(
                "dex-search",
                (b) => b && Array.isArray(b.pairs) && b.pairs.length === 0,
                () =>
                  fetchDexScreener(
                    DEXSCREENER_API +
                      "/latest/dex/search?q=" +
                      encodeURIComponent(symbol),
                    { schema: "dexPairList", run },
                  ),
              ),
            ),
        );

        addresses = Object.keys(map).slice(0, 30);
        if (!addresses.length && !trendingCoins.length) {
          if (providerAnswered === 0) {
            // WP-02A Phase D: every provider is unavailable — a FAILED
            // scan that established no reliable coverage.
            throw new Error(
              "No candidates — discovery providers unavailable",
            );
          }
          // WP-02A Phase D: every provider ANSWERED (ok or
          // confirmed-empty) and there are no candidates — a COMPLETED
          // scan with a confirmed absence of data, never reported as a
          // failure.
          if (run)
            run.count("scan:confirmed-empty-providers", providerAnswered);
        }

        let pairsResp = { pairs: [] };
        if (addresses.length) {
          const pairsAttempt = await providerAttempt(
            "dex-pairs",
            (b) => {
              const arr = Array.isArray(b) ? b : b && b.pairs;
              return Array.isArray(arr) && arr.length === 0;
            },
            () =>
              fetchDexScreener(
                DEXSCREENER_API +
                  "/latest/dex/tokens/" +
                  addresses.join(","),
                { schema: "dexPairList", run },
              ),
          );
          if (!pairsAttempt.answered) throw pairsAttempt.error;
          pairsResp = pairsAttempt.value;
        }

        const pairs = Array.isArray(pairsResp)
          ? pairsResp
          : pairsResp && Array.isArray(pairsResp.pairs)
            ? pairsResp.pairs
            : [];

        discoveredPairs = pairs.slice();
        trendingSearches.forEach((result) => {
          if (!result.answered || !result.value) return;
          const searched = Array.isArray(result.value?.pairs)
            ? result.value.pairs
            : [];
          discoveredPairs.push(
            ...searched.map((pair) => ({
              ...pair,
              discoverySources: ["coinpaprika-trending", "dex-search"],
            })),
          );
        });
      }

      // ── WP-02A Phase C: chain-aware deduplication ──────────────
      // The baseline keyed candidates by baseToken.address alone, so
      // the same contract deployed on two supported chains (identical
      // address, different chainId) collided and one VALID distinct
      // asset was silently discarded. The canonical key is chainId +
      // address (EVM addresses lower-cased; Solana addresses are
      // case-sensitive base58 and are compared verbatim).
      const tokenKey = (chainId, address) => {
        if (typeof chainId !== "string" || !chainId) return null;
        if (typeof address !== "string" || !address) return null;
        return chainId === "solana"
          ? chainId + ":" + address
          : chainId + ":" + address.toLowerCase();
      };
      const byToken = newMap();
      let duplicatesRemoved = 0;
      discoveredPairs.forEach((p) => {
        if (!p || typeof p !== "object") return;
        const a = p.baseToken && p.baseToken.address;
        if (typeof a !== "string") return;
        if (!CHAINS[p.chainId]) return;
        const sources = new Set([
          ...(map[a]?.sources || []),
          ...(p.discoverySources || []),
        ]);
        if (loadedFromWorker) sources.add("worker-snapshot");
        else sources.add("dex-market-pair");

        const candidate = { ...p, discoverySources: [...sources] };
        const k = tokenKey(p.chainId, a);
        if (!k) return;
        const existing = byToken[k];
        if (
          !existing ||
          (candidate.liquidity?.usd || 0) > (existing.liquidity?.usd || 0)
        ) {
          if (existing) duplicatesRemoved += 1;
          byToken[k] = candidate;
        } else {
          duplicatesRemoved += 1;
          existing.discoverySources = [
            ...new Set([
              ...(existing.discoverySources || []),
              ...candidate.discoverySources,
            ]),
          ];
        }
      });
      if (run) {
        run.count("scan:raw-candidates", discoveredPairs.length);
        if (duplicatesRemoved)
          run.count("scan:duplicates-removed", duplicatesRemoved);
      }

      candidates = Object.values(byToken).map((p) => ({
        pair: p,
        analysis: score(p),
      }));
      if (run) {
        run.count("scan:scored", candidates.length);
        const incomplete = candidates.filter(
          (g) => g.analysis.dataGaps && g.analysis.dataGaps.length,
        ).length;
        if (incomplete) run.count("scan:incomplete-evidence", incomplete);
        run.count(
          "scan:chains-covered",
          new Set(candidates.map((g) => g.pair.chainId)).size,
        );
      }
      // WP-02C F7: deterministic ranking — score desc, then the
      // chain-aware canonical identity. The pre-cutoff selection of the
      // top-24 must not depend on provider-response input order.
      candidates.sort(compareRankedCandidates);
      const enriched = candidates
        .filter((g) => g.analysis.score >= minScore)
        .slice(0, 24);

      const eligible = enriched.filter(isShieldEligible);
      const uncached = [];
      for (const g of eligible) {
        if (uncached.length >= MAX_FRESH_SHIELD_PER_SCAN) break;
        const key = shieldCacheKey(g.pair.baseToken.address, g.pair.chainId);
        if (key && getCachedShield(key)) continue;
        uncached.push(g);
      }
      if (run) {
        run.count("scan:eligible-for-shield", eligible.length);
        if (uncached.length)
          run.count("scan:shield-checks-fresh", uncached.length);
      }
      if (uncached.length)
        await enrichShieldResults(uncached, SHIELD_CONCURRENCY, run);

      for (const g of enriched) {
        recordObservation(g);
        observeOwner(g);
      }

      if (W.deployerGraph && typeof W.deployerGraph.get === "function") {
        const deployerUncached = [];
        for (const g of enriched) {
          if (deployerUncached.length >= MAX_FRESH_DEPLOYER_PER_SCAN) break;
          const addr = g.pair.baseToken.address;
          const chainKey = g.pair.chainId;
          if (!addr || !chainKey) continue;

          const shieldKey = shieldCacheKey(addr, chainKey);
          const shield = shieldKey ? getCachedShield(shieldKey) : null;
          if (!shield) continue;
          if (shield.error || shield.noData || shield.unsupported) continue;
          const creator = shield.creator;
          if (!creator || typeof creator !== "object") continue;
          if (typeof creator.address !== "string" || !creator.address.trim())
            continue;

          const cached = W.deployerGraph.get(chainKey, addr);
          if (cached) continue;
          deployerUncached.push(g);
        }
        if (deployerUncached.length) {
          await enrichDeployerResults(deployerUncached, DEPLOYER_CONCURRENCY);
        }
      }

      // ══ Phase E — per-candidate risk + context-aware score ══
      const smartMoneyPromises = enriched.map(async (g) => {
        const addr = g.pair.baseToken.address;
        const chainKey = g.pair.chainId;
        const key = shieldCacheKey(addr, chainKey);
        const shield = key ? getCachedShield(key) : null;
        const observation = buildObservation(shield, g.pair);

        // WP-02C convergence delivery correction: the holder-level
        // evidence the smart-money entry assessment consumes is carried
        // by the market-structure observation contract at
        // concentration.top10Wallets — the measured, F4-normalized
        // top-holder rows of the Shield assessment (canonical identity,
        // provider provenance and sample/receipt freshness ride on the
        // observation itself). The previous read of a top-level
        // `observation.holders` array referenced a field the contract
        // never carried, so candidateWallets was never built, the entry
        // assessment never ran, and the convergence-requiring actionable
        // gate could never pass (the disclosed delivery reality in the
        // wp02cAcceptanceCorrections ledger entry — the positive
        // actionable path and the treatment cohort were unreachable).
        // No wallet candidates are fabricated: the addresses come only
        // from the measured provider rows, and an observation without
        // measured holder rows exposes no array at all.
        const holderRows =
          observation &&
          observation.concentration &&
          Array.isArray(observation.concentration.top10Wallets)
            ? observation.concentration.top10Wallets
            : null;

        let smartMoneySignal = null;
        if (
          (chainKey === "ethereum" || chainKey === "solana") &&
          holderRows
        ) {
          const candidateWallets = holderRows
            .map((h) => h.address)
            .filter(Boolean);

          if (
            candidateWallets.length >= 3 &&
            W.smartMoney &&
            W.smartMoney.entryAssessment
          ) {
            try {
              smartMoneySignal = await W.smartMoney.entryAssessment.evaluate(
                chainKey,
                addr,
                candidateWallets,
              );
            } catch (e) {
              console.warn("[Gems] Smart Money evaluation failed:", e.message);
            }
          }
        }
        return smartMoneySignal;
      });

      const smartMoneySignals = await Promise.all(smartMoneyPromises);

      for (let i = 0; i < enriched.length; i++) {
        const g = enriched[i];
        const addr = g.pair.baseToken.address;
        const chainKey = g.pair.chainId;
        const key = shieldCacheKey(addr, chainKey);
        const shield = key ? getCachedShield(key) : null;
        const observation = buildObservation(shield, g.pair);

        let graphReport = null;
        // The behavioural wallet graph stays gated on evidence the
        // current providers do not deliver: its rows require per-holder
        // buy timing/amount/funding-source fields (boughtAt, amount,
        // fundingSource) that the Shield holder rows (address, percent,
        // lock/contract flags) do not carry. Feeding the observation's
        // measured rows would fabricate co-timing (every row would read
        // boughtAt 0 — an all-pairs "cluster" with 0% supply) — exactly
        // the unknown-becomes-evidence defect class WP-02C closed.
        // Revisit when a provider delivers graph-shaped holder evidence
        // (separate work package; the observation contract then gains
        // the graph's row shape).
        if (
          W.walletGraph &&
          observation &&
          Array.isArray(observation.holders)
        ) {
          graphReport = W.walletGraph.get(chainKey, addr);
          if (!graphReport) {
            graphReport = W.walletGraph.analyse(
              chainKey,
              addr,
              observation.holders,
              observation.fundingEdges || null,
            );
            if (graphReport) W.walletGraph.set(chainKey, addr, graphReport);
          }
        }

        g.smartMoneySignal = smartMoneySignals[i];
        g.risk = computeRiskAssessment(g, shield, observation, graphReport);
        g.shield = shield;
        g.observation = observation;
        g.graphReport = graphReport;

        if (
          W.memeOpportunity &&
          typeof W.memeOpportunity.analyze === "function"
        ) {
          g.analysis.opportunity = W.memeOpportunity.analyze(g.pair, {
            security: g.risk,
            shield,
            observation,
            graphReport,
            sourceCount: Math.max(
              1,
              (g.pair.discoverySources || []).length +
                (shield && !shield.error ? 1 : 0),
            ),
          });
          // WP-02C F1 (second overlay site): the engine score applies
          // only when finite — an unscoreable engine verdict leaves the
          // honest gem-v2 heuristic score (and its scoreVersion) in
          // place instead of nulling the candidate out of the render.
          if (Number.isFinite(g.analysis.opportunity.opportunityScore)) {
            g.analysis.score = g.analysis.opportunity.opportunityScore;
            g.analysis.scoreVersion = g.analysis.opportunity.methodologyVersion;
          }
          g.analysis.reasons = [
            ...g.analysis.reasons,
            ...g.analysis.opportunity.reasons,
          ].slice(0, 10);
        }

        const sm = g.smartMoneySignal;
        if (sm && sm.hasConvergence === true) {
          g.analysis.score = Math.min(100, g.analysis.score + 20);
          g.analysis.reasons.unshift(
            `💰 Smart Money confirmed (${sm.independentCount} wallets)`,
          );
        } else if (sm && sm.reason === "sybil-cluster-detected") {
          g.analysis.score = Math.floor(g.analysis.score * 0.3);
          g.analysis.reasons.unshift(
            "🚩 Smart money: coordinated sybil cluster",
          );
        } else if (
          sm &&
          (sm.reason === "not-enough-wallets" ||
            sm.reason === "insufficient-profiled-wallets" ||
            sm.reason === "no-candidates")
        ) {
          g.analysis.reasons.unshift(
            `ℹ️ Smart money: ${String(sm.reason).replace(/-/g, " ")}`,
          );
        } else if (sm && sm.ok === true) {
          g.analysis.score = Math.max(0, g.analysis.score - 10);
          g.analysis.reasons.unshift(
            `⚠️ Smart money: ${String(sm.reason).replace(/-/g, " ")}`,
          );
        }

        g.analysis.score = Math.max(0, Math.min(100, g.analysis.score));
      }

      // WP-02C F7: the final ranking applies the SAME deterministic
      // comparator — equal measured scores order by canonical identity,
      // never by the enrichment pass's input order.
      enriched.sort(compareRankedCandidates);
      const results = enriched.filter((g) => g.analysis.score >= minScore);
      if (run) {
        run.count("scan:ranked", results.length);
      }

      try {
        if (results.length) {
          mergeRecentGems(results.map(projectGemForCache));
        }
      } catch (e) {
        console.warn("[Gems] Recent-gems persistence failed:", e && e.message);
      }

      for (const g of results) {
        if (!g.risk || !g.risk.deployerAddr) continue;
        recordDeployerSeen(
          g.pair.chainId,
          g.risk.deployerAddr,
          g.risk.verdict.key === "danger",
        );
      }

      const shown = results.filter((g) => {
        if (chainFilter && g.pair.chainId !== chainFilter) return false;
        if (hideRisk && g.risk && g.risk.verdict.key === "danger") return false;
        if (onlyPass && (!g.risk || g.risk.verdict.key !== "pass"))
          return false;
        return true;
      });
      if (run) {
        run.count("scan:shown", shown.length);
        run.count("scan:completed", 1);
        if (!candidates.length)
          run.count("scan:completed-zero-candidates", 1);
      }

      for (const g of results) {
        const addr = g.pair.baseToken.address;
        const chainKey = g.pair.chainId;
        const cacheKey = shieldCacheKey(addr, chainKey);
        const isDanger = g.risk && g.risk.verdict.key === "danger";
        const isFirstSeen = !!(cacheKey && !seen[cacheKey]);

        // ── Phase 4: persist every alert-worthy observation ──────────
        // Persistence is an observation record for the cohort comparison,
        // NOT a user notification. The pre-registration's §Control
        // definition requires both smart-money-converged alerts
        // (treatment) AND non-converged alerts (control). Gating
        // persistence on hasConvergence makes the control cohort
        // impossible to construct. See docs/phase-status.md
        // §"Phase 4 — persistence gate discovery".
        // WP-02B Phase D: an actionable recommendation requires COMPLETE
        // risk-critical evidence. A candidate missing liquidity, age or
        // h24 momentum stays visible and provisional but cannot be
        // promoted into the alert corpus — missing evidence is never
        // converted into a positive recommendation assertion.
        if (
          isFirstSeen &&
          g.analysis.score >= 70 &&
          !isDanger &&
          !hasCriticalEvidenceGap(g.analysis)
        ) {
          persistMemeAlert(g).catch(() => {});
        }

        // ── Notification gate — what the user actually sees ──────────
        // Remains gated on smart-money convergence: the toast, Telegram,
        // thesis, and track-record entries are user-visible signals that
        // need the extra evidence. Persistence is NOT here.
        // WP-02B Phase D: same completeness eligibility as the alert
        // corpus — an incomplete candidate cannot become a user-facing
        // recommendation solely because an unmeasured risk was omitted.
        // WP-02C F6: the whole actionable-eligibility decision is now
        // the explicit isActionableRecommendation contract (valid PASS/
        // CAUTION verdict from the current methodology, complete
        // risk-critical evidence, provider assessment available, frozen
        // ≥70 threshold, smart-money convergence). The previous
        // "!isDanger && !hasCriticalEvidenceGap" reading let a MISSING,
        // malformed or UNKNOWN risk assessment pass the gate — "not
        // proven dangerous" is not "safe" (docs/product-boundary.md
        // §2.6: unknown ≠ safe). DANGER stays blocked; the CAUTION
        // policy is unchanged.
        if (isFirstSeen && isActionableRecommendation(g, { requireSmartMoneyConvergence: true })) {
          const shield = g.shield || null;
          const symbolRaw = g.pair.baseToken.symbol;
          const symbolSafe = esc(symbolRaw);
          const reasonLines = (g.analysis.reasons || [])
            .slice(0, 4)
            .map((r) => "• " + r)
            .join("\n");
          const riskLine = g.risk
            ? `\n${g.risk.verdict.label} — risk ${g.risk.risk}/100` +
              (g.risk.flags.length
                ? "\n" +
                  g.risk.flags
                    .slice(0, 3)
                    .map((f) => "• " + f.text)
                    .join("\n")
                : "")
            : "";
          const msg =
            `🤖 <b>Gem detected:</b> ${symbolSafe} on ${esc(chainKey)} — score ${g.analysis.score} (${esc(g.analysis.scoreVersion)})\n` +
            (reasonLines ? reasonLines + "\n" : "") +
            shieldSummary(shield) +
            riskLine;
          W.ui.toast(
            `Gem detected: ${symbolSafe} — score ${g.analysis.score}`,
            "ok",
            6000,
          );
          if (W.tg) W.tg.notify("gem:" + cacheKey, msg);
          autoCreateThesis(g, addr, shield, g.risk);
          if (W.trackRecord) {
            const priceAtCapture = parseFloat(g.pair.priceUsd);
            W.trackRecord.createFromGemAlert({
              symbol: symbolRaw,
              chainId: chainKey,
              contractAddress: addr,
              priceAtCapture: Number.isFinite(priceAtCapture)
                ? priceAtCapture
                : null,
              scenario: "Bullish scenario",
              confidence: null,
              reasons: g.analysis.reasons,
              methodologyVersion: g.analysis.scoreVersion,
            });
          }
        }
        if (cacheKey) seen[cacheKey] = 1;
      }

      const statsEl = view.querySelector("#g-stats");
      if (statsEl) {
        const passed = results.filter(
          (g) => g.risk && g.risk.verdict.key === "pass",
        ).length;
        const danger = results.filter(
          (g) => g.risk && g.risk.verdict.key === "danger",
        ).length;
        statsEl.innerHTML = `
          <div class="card stat"><div class="stat-label">Candidates scanned</div><div class="stat-big">${esc(addresses.length)}</div></div>
          <div class="card stat"><div class="stat-label">Chains covered</div><div class="stat-big">${esc(new Set(enriched.map((g) => g.pair.chainId)).size)}</div></div>
          <div class="card stat"><div class="stat-label">Gems ≥ ${esc(minScore)}</div><div class="stat-big">${esc(results.length)}${shown.length < results.length ? " (showing " + esc(shown.length) + ")" : ""}</div></div>
          <div class="card stat"><div class="stat-label">✅ Pass / 🚫 Danger</div><div class="stat-big">${esc(passed)} / ${esc(danger)}</div></div>
        `;
      }

      if (shown.length) {
        body.innerHTML = `<div class="grid-2">${shown.map((g) => _renderGemCard(g)).join("")}</div>`;
        body.querySelectorAll("[data-shield-check]").forEach((btn) => {
          btn.onclick = async () => {
            btn.textContent = "Checking…";
            btn.disabled = true;
            const shield = await checkShield(
              btn.dataset.addr,
              btn.dataset.chain,
              { symbol: btn.dataset.symbol },
            );
            const slot = btn.closest(".shield-slot");
            if (slot) {
              slot.innerHTML = `<div class="kv-row"><span class="muted">Security</span><span>${esc(shieldSummary(shield))}</span></div>`;
            }
          };
        });
      } else {
        // WP-02A Phase F: the rendered scanner distinguishes a
        // COMPLETED scan with a confirmed absence of candidates from a
        // FAILED scan that established no reliable coverage.
        const emptyNote = !candidates.length
          ? "Discovery providers answered — confirmed absence of candidates right now."
          : "Lower the min score or wait for the next auto-scan";
        body.innerHTML = W.ui.empty(
          "🤖",
          "No gems above the threshold right now",
          emptyNote,
        );
      }
    } catch (e) {
      if (run) run.count("scan:failed", 1);
      try {
        const chainFilter = view.querySelector("#g-chain")?.value || "";
        const hideRisk = view.querySelector("#g-hide-risk")?.checked || false;
        const onlyPass = view.querySelector("#g-only-pass")?.checked || false;
        if (renderCachedGems(body, { chainFilter, hideRisk, onlyPass })) {
          return;
        }
      } catch (_) {
        /* fall through */
      }
      // WP-02A Phase D: the failure message distinguishes a partial
      // outage (some providers answered) from a total outage (no
      // reliable coverage was established).
      const coverageNote = providerAnswered
        ? "Some discovery providers answered — coverage is partial."
        : "Discovery providers unavailable — no reliable coverage was established";
      body.innerHTML = `<p class="muted">Gem scan failed: ${esc(e.message)} — ${coverageNote} (try ⟳ or another network).</p>`;
    } finally {
      // ── WP-02A Phase D: freeze the run receipt ───────────────
      if (run) {
        let receipt = null;
        try {
          receipt = run.snapshot();
        } catch (_) {
          receipt = null;
        }
        lastRunReceipt = receipt;
        const statsEl =
          view && view.querySelector ? view.querySelector("#g-stats") : null;
        if (statsEl && receipt) {
          const c = receipt.measured.counters;
          const kinds = ["ok", "confirmed-empty", "invalid", "unavailable"];
          const totals = kinds.map((k) => {
            let total = 0;
            for (const key of Object.keys(c)) {
              if (
                key.startsWith("scan:provider:") &&
                key.endsWith(":" + k)
              )
                total += c[key];
            }
            return total;
          });
          const answered = totals[0] + totals[1];
          const attemptsTotal = totals[0] + totals[1] + totals[2] + totals[3];
          const card = document.createElement("div");
          card.className = "card stat";
          card.innerHTML =
            '<div class="stat-label">Run coverage (measured)</div>' +
            `<div class="stat-big">${esc(String(answered))}/${esc(String(attemptsTotal))} provider answers</div>` +
            '<div class="muted text-2xs">' +
            `ok ${esc(String(totals[0]))} · confirmed-empty ${esc(String(totals[1]))} · invalid ${esc(String(totals[2]))} · unavailable ${esc(String(totals[3]))}` +
            ` · scored ${esc(String(c["scan:scored"] || 0))}` +
            ` · ranked ${esc(String(c["scan:ranked"] || 0))}` +
            ` · ${esc(String(receipt.durationMs))}ms` +
            (receipt.unknown.length
              ? " · unknown: " + esc(receipt.unknown.join(", "))
              : "") +
            "</div>";
          statsEl.appendChild(card);
        }
      }
    }
  }

  function _renderGemCard(g) {
    const p = g.pair;
    const a = g.analysis;
    const t = p.baseToken || {};
    const addr = t.address;
    const shield = g.shield;
    const assessment = g.risk;

    const shieldSection = shield
      ? `<div class="kv-row"><span class="muted">Security</span><span>${esc(shieldSummary(shield))}</span></div>`
      : `<button class="btn tiny mt" data-shield-check data-addr="${esc(addr)}" data-symbol="${esc(t.symbol)}" data-chain="${esc(p.chainId)}">🛡️ Verify Security</button>`;

    const observation = g.observation;
    const structureSection = marketStructureLine(observation);
    const trajectory = fetchTrajectory(p.chainId, addr);
    const trajectorySection = trajectoryLine(trajectory);

    const graphSection =
      g.graphReport && W.walletGraph
        ? `<div class="kv-row"><span class="muted">Clusters</span><span>${esc(W.walletGraph.summarise(g.graphReport))}</span></div>`
        : "";

    const ownerObservation = W.ownerAssociations
      ? W.ownerAssociations.get(p.chainId, addr)
      : null;
    const ownerSection = ownerLine(ownerObservation);

    const deployerObservation = W.deployerGraph
      ? W.deployerGraph.get(p.chainId, addr)
      : null;
    const deployerSection = deployerLine(deployerObservation);

    const smartMoneySection =
      g.smartMoneySignal && g.smartMoneySignal.hasConvergence
        ? `
      <div class="kv-row mt-8" style="background: rgba(0,255,0,0.1); padding: 4px; border-radius: 4px;">
        <span class="muted">💰 Smart Money</span>
        <span style="color: var(--green);"><b>${g.smartMoneySignal.independentCount} wallets converging</b></span>
      </div>
    `
        : "";

    const fallbackUrl =
      "https://dexscreener.com/" +
      encodeURIComponent(p.chainId || "") +
      "/" +
      encodeURIComponent(p.pairAddress || "");
    const externalUrl =
      safeExternalUrl(p.url) || safeExternalUrl(fallbackUrl) || "#";

    const reasons = Array.isArray(a.reasons) ? a.reasons : [];
    const firstReason = reasons[0] || "Insufficient evidence to summarize.";

    return `
      <div class="card" data-gem-card="${esc(addr)}">
        <div class="watch-head">
          <div>
            <b>${esc(t.symbol)}</b> <span class="muted small">${esc(t.name)}</span><br>
            ${chainTag(p.chainId)} <span class="muted small">age ${esc(ageText(a.ageH))}</span>
          </div>
          <div class="text-right">
            <span class="tag tag-lg ${esc(a.verdict[1])}">${esc(a.verdict[0])}</span>
            ${Array.isArray(a.dataGaps) && a.dataGaps.length ? '<span class="tag tag-provisional">provisional — incomplete evidence</span>' : ""}
            <div class="alt-num text-3xl">${esc(a.score)}</div>
            <div class="muted text-2xs">${esc(a.scoreVersion)}</div>
            <div class="mt-8">${riskBadge(assessment)}</div>
          </div>
        </div>
        <div class="meter-bar"><div class="meter-fill meter-fill-${pctBucket(a.score)}"></div></div>
        ${Number.isFinite(g._cachedAt) ? '<div class="muted text-2xs mt-8">cached ' + esc(hoursAgoText(g._cachedAt)) + "</div>" : ""}
        <div class="kv-row"><span class="muted">Price</span><span>${p.priceUsd != null ? "$" + esc(p.priceUsd) : "—"}</span></div>
        <div class="kv-row"><span class="muted">Liquidity / 24h Vol</span><span>${esc(moneyOrDash(a.liq))} / ${esc(moneyOrDash(a.vol))}</span></div>
        <div class="kv-row"><span class="muted">1h / 6h / 24h</span><span>${esc(pctOrDash(a.h1))} ${esc(pctOrDash(a.h6))} ${esc(pctOrDash(a.h24))}</span></div>
        ${Array.isArray(a.dataGaps) && a.dataGaps.length ? `<div class="kv-row"><span class="muted">Data gaps</span><span class="muted small">${esc(a.dataGaps.join(", "))} — not scored</span></div>` : ""}
        <div class="shield-slot">${shieldSection}</div>
        ${smartMoneySection}

        <!-- Collapsible Details Section -->
        <details class="mt-8">
          <summary class="muted small" style="cursor: pointer; outline: none; user-select: none;">
            ▶ Show deep analysis
          </summary>
          <div class="mt-8" style="border-left: 2px solid var(--border, #333); padding-left: 10px;">
            ${riskFlagsBlock(assessment)}
            ${structureSection}
            ${graphSection}
            ${trajectorySection}
            ${ownerSection}
            ${deployerSection}
          </div>
        </details>

        <p class="small muted mt-8"><b>Why it appeared:</b> ${esc(firstReason)}</p>
        ${
          reasons.length > 1
            ? `<ul class="tx-list">${reasons
                .slice(1, 4)
                .map((r) => `<li>${esc(r)}</li>`)
                .join("")}</ul>`
            : ""
        }
        <a class="btn tiny mt" href="#/token/${encodeURIComponent(t.symbol || "")}">📈 Analyze ${esc(t.symbol)}</a>
        <a class="btn tiny mt" target="_blank" rel="noopener noreferrer" href="${esc(externalUrl)}">📊 Open in DEX Screener ↗</a>
      </div>
    `;
  }

  async function render(view) {
    if (!view) return;
    const chainList = Object.keys(CHAINS).join(", ");
    view.innerHTML = `
      <div class="card">
        <div class="watch-head">
          <h3>🤖 Gem Agent — new-token scanner (v3 · composite risk + wallet graph)</h3>
          <div class="qa">
            <button class="btn ghost" id="g-validate" title="Run Phase 4 Backtester">📊 Performance</button>
            <label class="m-0">Min score
              <select id="g-min" class="w-auto">
                <option value="0">0</option>
                <option value="40" selected>40</option>
                <option value="60">60</option>
                <option value="70">70</option>
              </select>
            </label>
            <label class="m-0">Chain
              <select id="g-chain" class="w-auto">
                <option value="">All</option>
                ${Object.keys(CHAINS)
                  .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`)
                  .join("")}
              </select>
            </label>
            <label class="small m-0" title="Hides tokens whose composite risk verdict is Danger.">
              <input type="checkbox" id="g-hide-risk" class="w-auto">
              Hide 🚫 Danger
            </label>
            <label class="small m-0" title="Only shows tokens whose composite risk verdict is Pass.">
              <input type="checkbox" id="g-only-pass" class="w-auto">
              ✅ Pass only
            </label>
            <label class="small m-0">
              <input type="checkbox" id="g-auto" ${auto ? "checked" : ""} class="w-auto">
              Auto-scan 5 min
            </label>
            <button class="btn primary" id="g-go">▶ Scan now</button>
          </div>
        </div>
        <p class="muted small">Crawls DEX Screener boosts, new profiles, market pairs, and CoinPaprika trending symbols across Token Shield-supported chains (<b>${esc(chainList)}</b>), then deduplicates candidates by chain and token address. Every candidate gets an opportunity score (liquidity, volume quality, price action, participation, age, and evidence confidence) plus a composite scam-risk assessment (honeypot, sellability, mint/freeze authority, LP lock, holder concentration, deployer reputation, wallet-graph coordination, and external security APIs where available). Hard security vetoes always reject a token regardless of momentum. Memecoins can still go to zero — not financial advice, always verify with a small buy/sell first.</p>
      </div>
      <div class="cards" id="g-stats"></div>
      <div id="g-body">${W.ui.spinner()}</div>
    `;

    view.querySelector("#g-go").onclick = () => scan(view);
    view.querySelector("#g-min").onchange = () => scan(view);
    view.querySelector("#g-chain").onchange = () => scan(view);
    view.querySelector("#g-hide-risk").onchange = () => scan(view);
    view.querySelector("#g-only-pass").onchange = () => scan(view);

    view.querySelector("#g-validate").onclick = async () => {
      const btn = view.querySelector("#g-validate");
      btn.textContent = "Evaluating...";
      btn.disabled = true;

      try {
        if (
          !W.predictiveValidator ||
          typeof W.predictiveValidator.evaluateHistoricalAlerts !== "function"
        ) {
          W.ui.toast("Predictive validator not available.", "warn");
          return;
        }

        const report = await W.predictiveValidator.evaluateHistoricalAlerts();
        if (!report || !report.accounting) {
          W.ui.toast("No historical alerts available to evaluate yet.", "warn");
          return;
        }

        if (!report.metrics) {
          // ── FIX (Phase 4 audit Issue C): use the new accounting shape.
          //     total_alerts_recorded / eligible_for_evaluation / evaluated
          //     are the honest six-count breakdown. The old `total_alerts`
          //     and `unique_tokens` keys no longer exist after the validator
          //     change, so displaying them here would show `undefined`.
          const a0 = report.accounting;
          W.ui.modal({
            title: "📊 Fixed 24h Horizon Evaluation",
            body: `
              <div class="card">
                <h3>📊 Waiting for 24h horizon data</h3>
                <p class="muted mt">
                  No tokens could be evaluated yet. The D1 snapshot database requires at least 24 hours of history
                  before a fixed-horizon return can be calculated.
                </p>
                <p class="small muted mt">
                  Total Alerts Recorded: ${a0.total_alerts_recorded}<br>
                  Eligible for Evaluation: ${a0.eligible_for_evaluation}<br>
                  Evaluated: ${a0.evaluated}<br>
                  Unresolved (No Snapshot): ${a0.unresolved_no_snapshot}<br>
                  Unresolved (Unknown Liquidity): ${a0.unresolved_unknown_liquidity}<br>
                  Unresolved (Implausible Gain): ${a0.unresolved_implausible_gain}<br>
                  Excluded by Pre-Registered Rules: ${a0.excluded_by_rules === null ? "not computable (field not persisted)" : a0.excluded_by_rules}
                </p>
                <p class="small muted mt">Check back after ${new Date(Date.now() + 24 * 3600 * 1000).toLocaleString()}</p>
              </div>
            `,
            footer: `<button class="btn primary" data-a="modal-close">Close</button>`,
          });
          return;
        }

        const m = report.metrics;
        const a = report.accounting;
        const tradesHtml = report.trades
          .map(
            (t) => `
          <tr>
            <td><b>${W.gems._internal.esc(t.symbol)}</b> (${W.gems._internal.esc(t.chain)})</td>
            <td>$${t.entryPrice.toPrecision(4)}</td>
            <td>$${t.currentPrice.toPrecision(4)}</td>
            <td class="${t.isWin ? "text-up" : "text-down"}">${t.rawReturnPct}%</td>
            <td>${t.costPct}%</td>
            <td class="${t.isWin ? "text-up" : "text-down"}"><b>${t.netReturnPct}%</b></td>
            ${t.isRug ? '<td><span class="tag sell">RUG</span></td>' : "<td></td>"}
          </tr>
        `,
          )
          .join("");

        W.ui.modal({
          title: "📊 Fixed 24h Horizon Evaluation",
          body: `
            <div class="grid-2">
              <div class="card stat">
                <div class="stat-label">Coverage</div>
                <div class="stat-big">${m.coverageRate}</div>
              </div>
              <div class="card stat">
                <div class="stat-label">Win Rate</div>
                <div class="stat-big ${parseFloat(m.winRate) >= 50 ? "text-up" : "text-down"}">${m.winRate}</div>
              </div>
              <div class="card stat">
                <div class="stat-label">Median Net Return</div>
                <div class="stat-big ${parseFloat(m.medianNetReturn) >= 0 ? "text-up" : "text-down"}">${m.medianNetReturn}</div>
              </div>
              <div class="card stat">
                <div class="stat-label">Rug Rate</div>
                <div class="stat-big text-down">${m.rugRate}</div>
              </div>
            </div>
            <p class="muted small mt">
              <!-- ── FIX (Phase 4 audit Issue C): coverage denominator is
                   total_alerts_recorded, not unique_tokens. The validator
                   returns the six-count breakdown in report.accounting. -->
              Coverage = Evaluated ${a.evaluated} of ${a.total_alerts_recorded} recorded alerts
              (eligible: ${a.eligible_for_evaluation}).<br>
              Unresolved: no-snapshot=${a.unresolved_no_snapshot},
              unknown-liquidity=${a.unresolved_unknown_liquidity},
              implausible-gain=${a.unresolved_implausible_gain}.<br>
              Excluded by pre-registered rules:
              ${a.excluded_by_rules === null ? "not computable (field not persisted in alert payload)" : a.excluded_by_rules}.
            </p>
            <details class="mt">
              <summary class="muted small" style="cursor:pointer;">▶ Limitations</summary>
              <ul class="tx-list mt">
                <li><b>Horizon:</b> ${report._limitations.horizon}</li>
                <li><b>Data:</b> ${report._limitations.dataErrorsExcluded}</li>
                <li><b>Costs:</b> ${report._limitations.costModel}</li>
                <li><b>Coverage:</b> ${report._limitations.coverage}</li>
              </ul>
            </details>
            <div class="table-wrap mt">
              <table>
                <thead>
                  <tr><th>Token</th><th>Entry</th><th>24h Snapshot</th><th>Raw</th><th>Cost</th><th>Net</th><th></th></tr>
                </thead>
                <tbody>${tradesHtml}</tbody>
              </table>
            </div>
          `,
          footer: `<button class="btn primary" data-a="modal-close">Close</button>`,
        });
      } catch (e) {
        W.ui.toast("Validation failed: " + e.message, "error");
      } finally {
        btn.textContent = "📊 Performance";
        btn.disabled = false;
      }
    };

    view.querySelector("#g-auto").onchange = (e) => {
      auto = e.target.checked;
      clearInterval(timer);
      timer = null;
      if (auto) timer = setInterval(() => scan(view), 5 * 60 * 1000);
      W.ui.toast(
        auto ? "🤖 Agent armed — rescanning every 5 min" : "🤖 Agent paused",
        "info",
      );
    };
    if (auto && !timer) timer = setInterval(() => scan(view), 5 * 60 * 1000);
    await scan(view);
  }

  return {
    CHAINS,
    render,
    scan,
    checkShield,
    score,
    SCORE_VERSION,
    RISK_VERSION,
    RISK_WEIGHTS,
    VERDICT,
    // WP-02A Phase D: the frozen run-metrics receipt of the most
    // recent scan (null before the first scan). Consumers must treat
    // absent keys as "not measured", never as zero.
    lastRunMetrics: () => lastRunReceipt,
    _internal: {
      mergeRecentGems,
      fetchDexScreener,
      shieldCacheKey,
      isShieldEligible,
      isHighRisk,
      enrichShieldResults,
      getCachedShield,
      setCachedShield,
      buildObservation,
      marketStructureLine,
      fetchTrajectory,
      trajectoryLine,
      ownerLine,
      deployerLine,
      recordObservation,
      observeOwner,
      observeDeployer,
      enrichDeployerResults,
      persistMemeAlert,
      // WP-02B Phase D: evidence-completeness eligibility authority
      // (separate from the measured heuristic score).
      hasCriticalEvidenceGap,
      // WP-02C F6: the actionable-recommendation eligibility authority
      // (verdict validity + completeness + provider availability +
      // frozen threshold + convergence where required).
      isActionableRecommendation,
      // WP-02C F7: the shared deterministic ranking comparator (score
      // desc → missing scores last → chain-aware canonical identity).
      compareRankedCandidates,
      canonicalRankIdentity,
      getShieldCache: () => shieldCache,
      resetShieldCache: () => {
        shieldCache = newMap();
      },
      resetSeen: () => {
        seen = newMap();
      },
      esc,
      safeExternalUrl,
      computeRiskAssessment,
      riskBadge,
      riskFlagsBlock,
      getDeployerHistory,
      recordDeployerSeen,
      getDeployerStore: () => deployerStore,
      resetDeployerStore: () => {
        deployerStore = newMap();
        saveDeployerStore();
      },
      // ── Phase 4 test isolation: `deployerBackoffUntil` is module-level
      //    state. One test that triggers a provider failure sets a 5-minute
      //    backoff that cascades into every later test in the same mocha
      //    process. Expose a reset so tests can isolate.
      resetDeployerBackoff: () => {
        deployerBackoffUntil = 0;
      },
    },
    // ── WP-01 ingestion mapper (pure; exercised by regression
    //    fixtures for numeric/temporal/identity honesty) ──
    mapWorkerSnapshotToken,
  };
})();

console.log(
  "[Gems] Module loaded  — composite risk engine, deployer reputation, wallet graph, external adapters.",
);

'use strict';

// WP-02C F7 closure — deterministic candidate selection under score ties.
//
// Receipted finding F7: both active ranking sites in the discovery scan
// (js/features/gems.js — the pre-cutoff sort over all scored candidates
// and the final post-enrichment ranking) used the bare score-only
// comparator `b.analysis.score - a.analysis.score`. Array#sort is
// stable, so EQUAL scores preserved the INPUT order — and the input
// order of a discovery scan is provider-response order, not a canonical
// one. With more valid equal-score candidates than the top-24
// enrichment cutoff, WHICH candidates were selected (and their Shield
// enrichment assignments, budget consumption, notification eligibility
// and persisted records) depended on that arbitrary input order.
//
// This suite drives the REAL scan pipeline (buildScanDom + fetch-stub
// harness, the same one the WP-02A integration and WP-02C F6 suites
// use) against multiple deterministically shuffled input permutations
// of >24 equal-score candidates, and compares:
//   - the selected candidate identities (which 24 survive the cutoff),
//   - the final displayed order,
//   - the excluded identities.
//
// The authorized closure introduces ONE shared deterministic comparator
// (score desc → missing scores explicitly last → chain-aware canonical
// asset identity as the final tie-breaker), applied at BOTH sites.
// Measured-score behavior is unchanged; case-sensitive asset
// identifiers are never globally lowercased (the canonical identity
// module preserves Solana base58 case and canonicalizes EVM hex
// case-insensitively per chain).

const { expect } = require("chai");

describe("WP-02C F7 — deterministic selection under score ties", () => {
  const G = () => global.W.gems;

  const WORKER = "https://worker.test";

  // 26 equal-score candidates: identical market inputs, distinct
  // addresses ordered 0x0101…, 0x0202…, … 0x1a1a… (lexicographic hex
  // order == numeric order, so the canonical identity tie-breaker is
  // predictable in the test).
  const N = 26;
  const ADDR = (i) =>
    "0x" + Buffer.from([i]).toString("hex").repeat(20);
  const addrIdx = (a) => parseInt(a.slice(2, 4), 16);

  function token(i) {
    return {
      address: ADDR(i),
      chainId: "ethereum",
      symbol: "T" + i,
      liquidity: 1000000,
      volume24h: 3000000,
      pairCreatedAt: Date.now() - 36 * 3600 * 1000,
      priceChange: { h1: 12, h6: 18, h24: 55 },
      priceUsd: "0.5",
      sources: ["worker-snapshot"],
    };
  }

  function buildScanDom() {
    const root = document.createElement("div");
    root.innerHTML = `
      <select id="g-min"><option value="0" selected>0</option></select>
      <select id="g-chain"><option value="">All</option></select>
      <input type="checkbox" id="g-hide-risk">
      <input type="checkbox" id="g-only-pass">
      <div id="g-stats"></div>
      <div id="g-body"></div>
    `;
    document.body.appendChild(root);
    return root;
  }

  function installScanFetch(tokens, captures) {
    global.fetch = async (url, init) => {
      const u = String(url);
      const reply = (status, body) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => body,
      });
      if (u.includes("/discovery/snapshot")) {
        return reply(200, {
          tokens,
          _meta: { methodologyVersion: "discovery-v3" },
        });
      }
      if (u.includes("token-boosts")) return reply(200, []);
      if (u.includes("token-profiles")) return reply(200, []);
      if (u.includes("/latest/dex/tokens/")) return reply(200, { pairs: [] });
      if (u.includes("/latest/dex/search")) return reply(200, { pairs: [] });
      if (u.includes("/meme/alert")) {
        captures.alerts.push(JSON.parse((init && init.body) || "{}"));
        return reply(200, { ok: true });
      }
      if (/goplus|honeypot|rugcheck|shield/i.test(u)) {
        captures.shieldRequests.push(u);
        // The SAME measured-clean answer for every address — identical
        // security evidence keeps the candidates' scores tied.
        const m = /contract_addresses=0x([0-9a-f]+)/i.exec(u);
        const addr = m ? "0x" + m[1] : ADDR(1);
        return reply(200, {
          code: 1,
          result: {
            [addr.toLowerCase()]: {
              token_name: "Tie",
              token_symbol: "TIE",
              buy_tax: "0",
              sell_tax: "0",
              is_honeypot: "0",
              is_mintable: "0",
              is_proxy: "0",
              owner_percent: "0",
              top_10_holder_rate: "0.30",
              holder_count: "1200",
            },
          },
        });
      }
      throw new Error("unexpected fetch: " + u);
    };
  }

  // Deterministic PRNG (mulberry32) + Fisher–Yates shuffle.
  function seededShuffle(arr, seed) {
    let a = seed >>> 0;
    const rnd = () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  let originalFetch, originalUi, originalApi, originalWorkerBase;

  before(function () {
    // The real frozen engine + observation module: the browser bundle
    // always loads them (see the F6 suite's rationale).
    if (!global.W.memeContracts)
      require("../../js/intelligence/meme-contracts.js");
    if (!global.W.memeOpportunity)
      require("../../js/intelligence/meme-opportunity.js");
    if (!global.W.marketStructure)
      require("../../js/intelligence/market-structure.js");
  });

  beforeEach(async function () {
    originalFetch = global.fetch;
    originalUi = global.W.ui;
    originalApi = global.W.api;
    originalWorkerBase = global.W.workerBase;
    global.W.api = Object.assign({}, global.W.api, {
      trending: async () => ({ coins: [] }),
    });
    global.W.ui = {
      spinner: () => "<spinner>",
      empty: (_i, title) => '<div class="empty">' + String(title) + "</div>",
      toast: () => {},
      modal: () => {},
    };
    global.W.workerBase = WORKER;
    global.localStorage.clear();
    if (global.W.store && typeof global.W.store.clearAll === "function") {
      global.W.store.clearAll();
    }
    G()._internal.resetShieldCache();
    G()._internal.resetSeen();
    G()._internal.resetDeployerBackoff();
  });

  afterEach(function () {
    global.fetch = originalFetch;
    global.W.ui = originalUi;
    global.W.api = originalApi;
    global.W.workerBase = originalWorkerBase;
    global.localStorage.clear();
    if (global.W.store && typeof global.W.store.clearAll === "function") {
      global.W.store.clearAll();
    }
    G()._internal.resetShieldCache();
    G()._internal.resetSeen();
    document.body.innerHTML = "";
  });

  // Run one production scan over a given token order; return the
  // rendered identity order and the alert identities.
  async function runScan(tokens, captures) {
    installScanFetch(tokens, captures);
    const view = buildScanDom();
    await G().scan(view);
    await new Promise((r) => setTimeout(r, 60));
    const cards = [...view.querySelectorAll("[data-gem-card]")].map((el) =>
      el.getAttribute("data-gem-card").toLowerCase(),
    );
    return { cards };
  }

  it("the selected 24 across the top-24 cutoff, their order and the excluded identities are permutation-invariant (3 deterministic shuffles of 26 equal-score candidates)", async function () {
    this.timeout(60000);
    const base = Array.from({ length: N }, (_, i) => token(i + 1));
    const runs = [];
    for (const seed of [0xc0ffee, 0x1234abcd, 0x00beef00]) {
      const captures = { shieldRequests: [], alerts: [] };
      const tokens = seededShuffle(base, seed);
      const { cards } = await runScan(tokens, captures);
      runs.push({ seed, cards, captures });
      // 26 valid equal-score candidates, top-24 cutoff → exactly 24.
      expect(cards.length, "top-24 cutoff size").to.equal(24);
    }

    // The SELECTED identities are identical across permutations.
    const asSet = (r) => [...r.cards].sort().join(",");
    expect(asSet(runs[1]), "set invariant (perm 2 vs 1)").to.equal(asSet(runs[0]));
    expect(asSet(runs[2]), "set invariant (perm 3 vs 1)").to.equal(asSet(runs[0]));

    // The final DISPLAYED ORDER is identical across permutations.
    expect(runs[1].cards, "order invariant (perm 2 vs 1)").to.deep.equal(runs[0].cards);
    expect(runs[2].cards, "order invariant (perm 3 vs 1)").to.deep.equal(runs[0].cards);

    // The order is the canonical-identity ascending order (the
    // chain-aware tie-breaker), not the input order.
    const sorted = [...runs[0].cards].sort();
    expect(runs[0].cards, "canonical order").to.deep.equal(sorted);

    // The excluded pair is the same across permutations and is the
    // lexicographically-largest pair of the tied set.
    const all = base.map((t) => t.address.toLowerCase());
    const excluded = all.filter((a) => !runs[0].cards.includes(a));
    expect(excluded.length).to.equal(2);
    const excludedIdx = excluded.map(addrIdx).sort((a, b) => a - b);
    expect(excludedIdx, "excluded are the two largest identities").to.deep.equal([
      N - 1,
      N,
    ]);
    expect(runs[1].cards.includes(excluded[0]) || runs[1].cards.includes(excluded[1]), "perm 2 excludes the same pair").to.equal(false);
  });

  it("the canonical tie-breaker is chain-aware and case-preserving (comparator contract)", () => {
    const cmp = G()._internal.compareRankedCandidates;
    expect(cmp, "comparator exported for contract pinning").to.be.a("function");

    const gem = (chainId, address, score, withIdentity) => {
      const pair = { chainId, baseToken: { address, symbol: "T" } };
      if (withIdentity) {
        const id = global.W.assetIdentity.createAssetIdentity({
          chainId,
          address,
          symbol: "T",
        });
        if (id) pair.identity = id;
      }
      return { pair, analysis: { score } };
    };

    // Higher measured score first (unchanged semantics; the score branch
    // returns the difference — any negative value ranks a first).
    expect(
      cmp(gem("ethereum", ADDR(1), 80, false), gem("ethereum", ADDR(2), 70, false)),
    ).to.be.below(0);
    expect(
      cmp(gem("ethereum", ADDR(2), 70, false), gem("ethereum", ADDR(1), 80, false)),
    ).to.be.above(0);

    // Equal scores: canonical identity ascending.
    expect(
      cmp(gem("ethereum", ADDR(1), 80, false), gem("ethereum", ADDR(2), 80, false)),
    ).to.equal(-1);
    expect(
      cmp(gem("ethereum", ADDR(2), 80, false), gem("ethereum", ADDR(1), 80, false)),
    ).to.equal(1);
    expect(
      cmp(gem("ethereum", ADDR(3), 80, false), gem("ethereum", ADDR(3), 80, false)),
    ).to.equal(0);

    // EVM hex case does not change the identity (case-INSENSITIVE by
    // chain convention — the canonical module lowercases EVM refs).
    expect(
      cmp(
        gem("ethereum", ADDR(1).toUpperCase(), 80, false),
        gem("ethereum", ADDR(1), 80, false),
      ),
    ).to.equal(0);

    // Cross-chain: the same contract address on two EVM chains stays
    // DISTINCT and orders by the chain-aware identity (eip155:1 before
    // eip155:8453).
    const eth = gem("ethereum", ADDR(1), 80, true);
    const base = gem("base", ADDR(1), 80, true);
    expect(eth.pair.identity.assetId).to.not.equal(base.pair.identity.assetId);
    expect(cmp(eth, base)).to.equal(-1);
    expect(cmp(base, eth)).to.equal(1);

    // Solana base58 case is preserved (never globally lowercased): two
    // case-variant addresses are DISTINCT identities, and the uppercase
    // reference survives verbatim into the canonical assetId.
    const solA = gem("solana", "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", 80, true);
    const solB = gem("solana", "7xkxtg2cw87d97txjsdpbd5jbkhetqa83tzrujosgasu", 80, true);
    expect(solA.pair.identity).to.not.equal(null);
    expect(solB.pair.identity).to.not.equal(null);
    expect(solA.pair.identity.assetId).to.include("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    expect(solA.pair.identity.assetId).to.not.equal(solB.pair.identity.assetId);
    expect(cmp(solA, solB)).to.not.equal(0);

    // Missing/malformed scores are explicitly LAST (never read as 0).
    const noScore = gem("ethereum", ADDR(26), null, false);
    const anyScore = gem("ethereum", ADDR(1), 1, false);
    expect(cmp(noScore, anyScore)).to.equal(1);
    expect(cmp(anyScore, noScore)).to.equal(-1);
    expect(cmp(noScore, noScore)).to.equal(0);
    const nanScore = gem("ethereum", ADDR(25), NaN, false);
    expect(cmp(nanScore, anyScore)).to.equal(1);
  });
});

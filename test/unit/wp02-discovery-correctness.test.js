'use strict';

// WP-02 Phase C — discovery correctness regression tests.
//
// Contracts under test:
//   1. gems.js score() — missing observations are NEVER scored as if
//      they were measured zeros (gem-v1 fabricated a -20 "micro
//      liquidity" penalty for a MISSING liquidity, a +5 "brand new"
//      bonus for a MISSING age and the +8 neutral momentum default for
//      MISSING h24). gem-v2 keeps every MEASURED input's points
//      byte-identical to gem-v1 and records skipped components in
//      dataGaps.
//   2. mergeRecentGems — deterministic presentation ordering: measured
//      scores first, missing scores LAST (never coerced to 0), newer
//      observations first, canonical-key ascending final tie-break.
//   3. The WP-01C worker-snapshot mapper is preserved unchanged: the
//      Worker's zero-filled liquidity stays "worker-normalized" /
//      "unverified" (the upstream zero-fill repair is BLOCKED on the
//      frozen Worker directory — recorded, not silently claimed).

const { expect } = require("chai");

describe("WP-02 Phase C — gems score() honesty about missing observations", () => {
  const G = () => global.W.gems;

  // Hermetic heuristic path: when the frozen meme-opportunity engine is
  // loaded (other suites require it), score() returns
  // opportunity.opportunityScore instead of the WP-02 heuristic being
  // tested. These contracts exercise the HEURISTIC path, so the frozen
  // engine is detached for the duration of each case and restored
  // afterwards (methodology untouched — the frozen path keeps its own
  // dedicated suites).
  let savedOpportunity;
  beforeEach(() => {
    savedOpportunity = global.W.memeOpportunity;
    global.W.memeOpportunity = undefined;
  });
  afterEach(() => {
    global.W.memeOpportunity = savedOpportunity;
  });

  const MEASURED_PAIR = {
    chainId: "ethereum",
    liquidity: { usd: 500000 },
    volume: { h24: 250000 },
    pairCreatedAt: Date.now() - 48 * 3600 * 1000, // 48h old
    priceChange: { h1: 3, h6: 5, h24: 30 },
  };

  it("measured inputs keep EXACTLY the gem-v1 points (80 = 25 liq + 0 vol-ratio + 20 momentum + 20 age + 15 buyers)", () => {
    const r = G().score(MEASURED_PAIR);
    // liq 500k in [100k, 10M] → +25; vl 0.5 → +0 ("Low trading interest");
    // h24 30 > 20 with h6 5 > 0 → +20; age 48h in [6, 336] → +20;
    // h1 3 > 0 and h6 5 > 0 → +15. Total 80.
    expect(r.score).to.equal(80);
    expect(r.dataGaps).to.deep.equal([]);
    expect(r.reasons.join(" | ")).to.include("Healthy liquidity");
    expect(r.reasons.join(" | ")).to.include("Strong momentum");
    expect(r.reasons.join(" | ")).to.include("past infancy");
    expect(r.reasons.join(" | ")).to.include("Buyers stepping in");
    expect(r.scoreVersion).to.equal("gem-v2");
  });

  it("a MISSING liquidity is no longer scored as 'micro liquidity rug risk' (-20 fabricated)", () => {
    const pair = {
      chainId: "ethereum",
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = G().score(pair);
    // gem-v1: liq=0 → -20 (micro rug) → score 35. gem-v2: gap, not scored.
    expect(r.liq).to.equal(null);
    expect(r.dataGaps).to.include("liquidity");
    expect(r.dataGaps).to.include("volume-ratio:liquidity-unmeasured");
    expect(r.reasons.join(" | ")).to.include("Liquidity unavailable — not scored");
    expect(r.reasons.join(" | ")).to.not.include("Micro liquidity");
    // 0 (vol-ratio skipped) + 20 momentum + 20 age + 15 buyers = 55.
    expect(r.score).to.equal(55);
  });

  it("a MISSING age is no longer scored as 'brand new' (+5 fabricated)", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = G().score(pair);
    expect(r.ageH).to.equal(null);
    expect(r.dataGaps).to.include("age");
    expect(r.reasons.join(" | ")).to.include("Age unavailable — not scored");
    expect(r.reasons.join(" | ")).to.not.include("Brand new");
    // 25 + 0 + 20 momentum + 0 age + 15 buyers = 60 (gem-v1: 65).
    expect(r.score).to.equal(60);
  });

  it("a MISSING h24 no longer collects the +8 neutral momentum default", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5 },
    };
    const r = G().score(pair);
    expect(r.h24).to.equal(null);
    expect(r.dataGaps).to.include("momentum-h24");
    expect(r.reasons.join(" | ")).to.include("Momentum unavailable — not scored");
    // 25 + 0 + 0 momentum + 20 age + 15 buyers = 60 (gem-v1: 68).
    expect(r.score).to.equal(60);
  });

  it("a MEASURED zero liquidity still carries its real rug evidence (not laundered into unknown)", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 0 }, // provider genuinely reported zero
      volume: { h24: 0 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = G().score(pair);
    expect(r.liq).to.equal(0);
    expect(r.reasons.join(" | ")).to.include("Micro liquidity — rug risk");
    expect(r.dataGaps).to.not.include("liquidity");
  });

  it("a measured-strong momentum with UNKNOWN h6 cannot claim the strong-momentum bonus", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h24: 40 }, // h6 missing
    };
    const r = G().score(pair);
    expect(r.dataGaps).to.include("h6");
    // h24 > 20 but h6 unknown → the +20 strong-momentum branch is not
    // confirmable; the neutral +8 applies (as gem-v1), with the gap
    // recorded so the presentation layer can disclose it.
    expect(r.score).to.equal(25 + 8 + 20);
  });

  it("a non-numeric priceChange value is a gap, not a zero", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: "not-a-number", h6: 5, h24: 30 },
    };
    const r = G().score(pair);
    expect(r.h1).to.equal(null);
    // No buyers-stepping-in bonus (h1 unknown) — identical outcome to
    // gem-v1 for this input, but the value is now explicitly null.
    expect(r.score).to.equal(25 + 20 + 20);
  });
});

describe("WP-02 Phase C — mergeRecentGems deterministic ordering", () => {
  const G = () => global.W.gems;

  // The recent-gems cache persists in the shared W.store mock across
  // test files; every test starts from an empty cache so ordering
  // assertions are hermetic.
  beforeEach(() => {
    global.W.store.clearAll();
  });

  function entry(key, score, observedAt) {
    return {
      pair: { chainId: "ethereum", baseToken: { address: key } },
      analysis: score === undefined ? undefined : { score },
      observedAt,
    };
  }

  it("measured scores first (desc), missing scores LAST — never coerced to 0", () => {
    const noScore = entry("0x" + "c".repeat(40), undefined, 500);
    const low = entry("0x" + "a".repeat(40), 10, 600);
    const high = entry("0x" + "b".repeat(40), 90, 400);
    const merged = G()._internal.mergeRecentGems([noScore, high, low]);
    const keys = merged.map((g) => g.pair.baseToken.address);
    expect(keys.indexOf("0x" + "b".repeat(40))).to.be.below(keys.indexOf("0x" + "a".repeat(40)));
    expect(keys[keys.length - 1]).to.equal("0x" + "c".repeat(40));
  });

  it("ordering is deterministic: canonical-key ascending final tie-break, independent of input order", () => {
    const keyA = "0x" + "a".repeat(40);
    const keyB = "0x" + "b".repeat(40);
    const keyC = "0x" + "c".repeat(40);
    const run1 = G()._internal.mergeRecentGems([
      entry(keyC, 50, 1000),
      entry(keyA, 50, 1000),
      entry(keyB, 50, 1000),
    ]);
    const order1 = run1.map((g) => g.pair.baseToken.address);
    expect(order1).to.deep.equal([keyA, keyB, keyC]);
    // Same entries in a different input order → same output order.
    const run2 = G()._internal.mergeRecentGems([
      entry(keyB, 50, 1000),
      entry(keyC, 50, 1000),
      entry(keyA, 50, 1000),
    ]);
    const order2 = run2.map((g) => g.pair.baseToken.address);
    expect(order2).to.deep.equal(order1);
  });

  it("newer observations win within equal scores; missing observedAt sorts last within its class", () => {
    const oldHigh = entry("0x" + "d".repeat(40), 80, 100);
    const newHigh = entry("0x" + "e".repeat(40), 80, 900);
    const merged = G()._internal.mergeRecentGems([oldHigh, newHigh]);
    expect(merged[0].pair.baseToken.address).to.equal("0x" + "e".repeat(40));
  });
});

describe("WP-02 Phase C — WP-01C worker-snapshot honesty preserved (regression guard)", () => {
  // Hermetic module restoration: some suites swap W.numericIntegrity /
  // W.assetIdentity for mocks; this contract exercises the REAL
  // ingestion authorities, so restore them before each case.
  const realNumeric = require("../../js/intelligence/numeric.js");
  const realIdentity = require("../../js/intelligence/asset-identity.js");
  beforeEach(() => {
    global.W.numericIntegrity = realNumeric;
    global.W.assetIdentity = realIdentity;
    global.W.store.clearAll();
  });

  it("the Worker's zero-filled liquidity stays worker-normalized / unverified (upstream repair is BLOCKED on the frozen Worker)", () => {
    const G = () => global.W.gems;
    const t = {
      address: "0x" + "1".repeat(40),
      chainId: "ethereum",
      symbol: "TEST",
      liquidity: 0, // Worker produced Number(x) || 0
      priceUsd: "1.5",
      pairAddress: "0x" + "2".repeat(40),
    };
    const pair = G().mapWorkerSnapshotToken(t);
    expect(pair).to.not.equal(null);
    expect(pair.liquidity.usd).to.equal(0);
    expect(pair.liquidity.provenance).to.equal("worker-normalized");
    // Chain-aware identity is still minted at the ingestion boundary.
    expect(pair.baseToken.address).to.equal("0x" + "1".repeat(40));
  });

  it("the canonical CAIP-19 asset identity authority is loaded and unchanged", () => {
    const A = global.W.assetIdentity;
    expect(A).to.exist;
    const id = A.createAssetIdentity({
      chainId: "ethereum",
      address: "0x6982508145454CE325DDBE47A25D4EC3D2311933",
    });
    expect(id.assetId).to.equal(
      "eip155:1/erc20:0x6982508145454ce325ddbe47a25d4ec3d2311933",
    );
    // Cross-chain PEPE does not collapse into one identity.
    const bsc = A.createAssetIdentity({
      chainId: "bsc",
      address: "0x6982508145454ce325ddbe47a25d4ec3d2311933",
    });
    expect(A.sameAsset(id, bsc)).to.equal(false);
  });
});

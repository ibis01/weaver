const { expect } = require("chai");

describe("User Calibration Metric", () => {
  // Canonical contract for the fixture asset (Ethereum mainnet WETH
  // — a stable, public contract address used as a test fixture).
  const CONTRACT = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
  const CHAIN = "ethereum";

  beforeEach(() => {
    global.W.store.clearAll();
    global.W.journal = { all: () => global.W.store.get("test_journal", []) };
    global.W.decisionReplay = {
      evaluate: (d) => ({
        outcome:
          d._outcome === 1
            ? "successful"
            : d._outcome === 0
              ? "unsuccessful"
              : "inconclusive",
      }),
    };
  });

  // WP-01C: decisions carry an optional canonical identity. `mk`
  // attaches one by default so the calibration flow under test is the
  // canonical-association path; legacy (ticker-only) decisions are
  // covered by the dedicated quarantine tests below.
  function mk(stated, outcome, offsetDays, overrides = {}) {
    const d = {
      asset: "BTC",
      confidence: stated,
      price: 50000,
      timestamp: Date.now() - (offsetDays || 0) * 86400000,
      _outcome: outcome,
      ...overrides,
    };
    if (d.assetIdentity === undefined && !d.legacy) {
      d.assetIdentity = { chainId: "eip155:1", assetId: `eip155:1/erc20:${CONTRACT}`, address: CONTRACT, symbol: "BTC" };
    }
    delete d.legacy;
    return d;
  }

  // The request carries the canonical identity of the SAME contract.
  const assetRef = { chainId: CHAIN, address: CONTRACT, symbol: "BTC" };

  // Provide a lookup so the calibration module can evaluate outcomes.
  // Without it, evaluateAll skips every decision (correct behavior —
  // you cannot judge an outcome without a current price).
  const lookup = () => 55000;

  it("returns identity_unresolved when no canonical identity is supplied", () => {
    global.W.store.set("test_journal", [mk(0.9, 1), mk(0.8, 0)]);
    // WP-01C: ticker-only requests cannot be safely associated. Every
    // journal record is quarantined; the chain is never guessed.
    const r = global.W.calibration.forAsset({ symbol: "BTC" }, lookup);
    expect(r.score).to.be.null;
    expect(r.reason).to.equal("identity_unresolved");
    expect(r.quarantined).to.equal(2);
    expect(r.sampleSize).to.equal(0);
  });

  it("quarantines legacy ticker-only decisions instead of associating them", () => {
    const rows = [];
    for (let i = 0; i < 12; i++) {
      // Legacy record: ticker only, no resolvable identity.
      rows.push(mk(0.9, 1, i, { legacy: true }));
    }
    global.W.store.set("test_journal", rows);
    const r = global.W.calibration.forAsset(assetRef, lookup);
    expect(r.score).to.be.null;
    expect(r.reason).to.equal("insufficient_data");
    expect(r.sampleSize).to.equal(0);
    expect(r.quarantined).to.equal(12);
  });

  it("returns null score below the minimum sample size", () => {
    global.W.store.set("test_journal", [mk(0.9, 1), mk(0.8, 0)]);
    const r = global.W.calibration.forAsset(assetRef, lookup);
    expect(r.score).to.be.null;
    expect(r.reason).to.equal("insufficient_data");
    expect(r.sampleSize).to.equal(2);
  });

  it("returns a bounded score in [0, 1] once enough data exists", () => {
    const rows = [];
    for (let i = 0; i < 12; i++) rows.push(mk(0.9, 1, i));
    global.W.store.set("test_journal", rows);
    const r = global.W.calibration.forAsset(assetRef, lookup);
    expect(r.score).to.be.at.least(0);
    expect(r.score).to.be.at.most(1);
    expect(r.sampleSize).to.equal(12);
    expect(r.assetId).to.equal(`eip155:1/erc20:${CONTRACT}`);
  });

  it("scores overconfidence lower than well-calibrated decisions", () => {
    const good = [];
    for (let i = 0; i < 12; i++) good.push(mk(0.9, 1, i));
    global.W.store.set("test_journal", good);
    const goodScore = global.W.calibration.forAsset(assetRef, lookup).score;

    const bad = [];
    for (let i = 0; i < 12; i++) bad.push(mk(0.9, i % 2, i));
    global.W.store.set("test_journal", bad);
    const badScore = global.W.calibration.forAsset(assetRef, lookup).score;

    expect(badScore).to.be.lessThan(goodScore);
  });

  it("counts overconfident and underconfident decisions", () => {
    const rows = [];
    for (let i = 0; i < 8; i++) rows.push(mk(0.9, 0, i));
    for (let i = 0; i < 4; i++) rows.push(mk(0.1, 1, i));
    global.W.store.set("test_journal", rows);
    const r = global.W.calibration.forAsset(assetRef, lookup);
    expect(r.overconfident).to.equal(8);
    expect(r.underconfident).to.equal(4);
  });

  it("returns insufficient_evaluated_data when prices are unavailable", () => {
    const rows = [];
    for (let i = 0; i < 12; i++) rows.push(mk(0.9, 1, i));
    global.W.store.set("test_journal", rows);
    // No lookup — module must report "we cannot evaluate" honestly,
    // not fabricate a score.
    const r = global.W.calibration.forAsset(assetRef);
    expect(r.score).to.be.null;
    expect(r.reason).to.equal("insufficient_evaluated_data");
    expect(r.evaluated).to.equal(0);
  });

  it("does not expose a confidence-multiplying API", () => {
    expect(global.W.calibration.applyToConfidence).to.be.undefined;
    expect(global.W.calibration.factorFor).to.be.undefined;
  });
});

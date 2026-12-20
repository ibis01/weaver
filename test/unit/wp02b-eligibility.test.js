'use strict';

// WP-02B Phase D — evidence-completeness eligibility (semantic gate).
//
// This file is the re-authored WP-02B eligibility suite. The original
// receipted suite (17,542 B, git blob 297d0bc8…) was lost with the
// recycled working tree that carried the WP-02B Phase D delta before
// its channel publication; this re-authoring is derived from the same
// mandated contract (docs/wp02/wp02-discovery-reliability.md §9 and the
// authorization's Phase D specification) and is verified against the
// REAL reconstructed implementation. The original blob hash is NOT
// claimed; the file identity disclosed here is this file's own.
//
// Contracts under test — the five concepts stay SEPARATE (one
// methodology each, no second confidence methodology introduced):
//   1. measured heuristic score        — gems.js score() (gem-v2)
//   2. evidence completeness           — analysis.dataGaps
//   3. ranking eligibility             — mergeRecentGems ordering
//   4. actionable recommendation       — hasCriticalEvidenceGap gate on
//     eligibility                        the alert corpus + notification
//   5. canonical confidence            — W.events.computeConfidence
//                                        (frozen authority; gems adds none)
//
// Six mandated adversarial fixture pairs:
//   P1 known vs missing liquidity            (numerical + eligibility)
//   P2 verified zero vs worker-normalized zero
//   P3 known high risk vs unavailable risk
//   P4 valid vs future timestamps
//   P5 complete vs missing momentum
//   P6 successful vs unavailable provider coverage (live scan vs Worker
//      snapshot provenance)

const { expect } = require("chai");

describe("WP-02B Phase D — evidence-completeness eligibility gate", () => {
  const G = () => global.W.gems;

  // Hermetic heuristic path: score() returns the frozen meme-opportunity
  // engine's score when that module is loaded; these contracts exercise
  // the gem-v2 heuristic path, so the frozen engine is detached for the
  // duration of each case and restored afterwards (methodology untouched).
  let savedOpportunity;
  beforeEach(() => {
    savedOpportunity = global.W.memeOpportunity;
    global.W.memeOpportunity = undefined;
    global.W.store.clearAll();
  });
  afterEach(() => {
    global.W.memeOpportunity = savedOpportunity;
  });

  const MEASURED_PAIR = () => ({
    chainId: "ethereum",
    liquidity: { usd: 500000 },
    volume: { h24: 250000 },
    pairCreatedAt: Date.now() - 48 * 3600 * 1000, // 48h old — measured
    priceChange: { h1: 3, h6: 5, h24: 30 },
  });

  it("P1: a candidate with KNOWN liquidity is actionable-eligible while its MISSING-liquidity twin stays provisional (numerical + gate)", () => {
    const known = G().score(MEASURED_PAIR());
    expect(known.score).to.equal(80);
    expect(known.dataGaps).to.deep.equal([]);
    expect(G()._internal.hasCriticalEvidenceGap(known)).to.equal(false);

    const missing = MEASURED_PAIR();
    delete missing.liquidity;
    const r = G().score(missing);
    // gem-v1 fabricated a -20 "micro liquidity rug risk" from the absent
    // observation (score 35); gem-v2 scores only measured components:
    // 0 (vol-ratio skipped) + 20 momentum + 20 age + 15 buyers = 55.
    expect(r.score).to.equal(55);
    expect(r.dataGaps).to.include("liquidity");
    expect(r.dataGaps).to.include("volume-ratio:liquidity-unmeasured");
    // The missing-risk twin is NOT eligible for an actionable
    // recommendation even though its score (55) is a real measurement:
    expect(G()._internal.hasCriticalEvidenceGap(r)).to.equal(true);
  });

  it("P2: a VERIFIED zero liquidity keeps its measured rug evidence and eligibility; a worker-normalized zero is a provisional gap — never a rug reading", () => {
    const verified = MEASURED_PAIR();
    verified.liquidity = { usd: 0 }; // provider genuinely reported zero
    verified.volume = { h24: 0 };
    const rv = G().score(verified);
    expect(rv.liq).to.equal(0);
    expect(rv.reasons.join(" | ")).to.include("Micro liquidity — rug risk");
    expect(rv.dataGaps).to.not.include("liquidity");
    expect(rv.dataGaps).to.not.include("liquidity:worker-normalized-zero");
    // -20 measured + 20 momentum + 20 age + 15 buyers = 35; a MEASURED
    // risk is real evidence — the candidate stays eligibility-complete
    // on the liquidity axis (no liquidity gap of any kind).
    expect(rv.score).to.equal(35);
    expect(G()._internal.hasCriticalEvidenceGap(rv)).to.equal(false);

    const unverified = MEASURED_PAIR();
    unverified.liquidity = { usd: 0, provenance: "worker-normalized" };
    const ru = G().score(unverified);
    expect(ru.liq).to.equal(null);
    expect(ru.dataGaps).to.include("liquidity");
    expect(ru.dataGaps).to.include("liquidity:worker-normalized-zero");
    expect(ru.reasons.join(" | ")).to.not.include("Micro liquidity");
    expect(G()._internal.hasCriticalEvidenceGap(ru)).to.equal(true);
  });

  it("P3: KNOWN high risk yields the danger verdict; UNAVAILABLE risk yields Unverified — never a fabricated pass", () => {
    const gem = () => ({
      pair: { chainId: "ethereum", baseToken: { address: "0x" + "a".repeat(40) } },
      analysis: G().score(MEASURED_PAIR()),
    });
    const knownRisk = G()._internal.computeRiskAssessment(
      gem(),
      { honeypot: true }, // measured high-risk evidence
      null,
      null,
    );
    expect(knownRisk.risk).to.be.at.least(60);
    expect(knownRisk.verdict.key).to.equal("danger");
    expect(
      knownRisk.flags.map((f) => f.text).join(" | "),
    ).to.include("Honeypot");

    // Unavailable risk signal (no shield, no structure, no deployer and
    // no graph data): the verdict is UNKNOWN — the absent observation is
    // never converted into a "safe" conclusion.
    const unavailable = G()._internal.computeRiskAssessment(gem(), null, null, null);
    expect(unavailable.verdict.key).to.equal("unknown");
    expect(unavailable.verdict.label).to.include("Unverified");
  });

  it("P4: a VALID timestamp scores its measured age; a FUTURE timestamp is an invalid observation — age unknown, provisional, no 'brand new' bonus", () => {
    const valid = G().score(MEASURED_PAIR());
    expect(valid.ageH).to.be.a("number");
    expect(valid.dataGaps).to.not.include("age");
    expect(G()._internal.hasCriticalEvidenceGap(valid)).to.equal(false);

    const future = MEASURED_PAIR();
    future.pairCreatedAt = Date.now() + 3600 * 1000; // provider nonsense
    const rf = G().score(future);
    expect(rf.ageH).to.equal(null);
    expect(rf.dataGaps).to.include("age");
    expect(rf.reasons.join(" | ")).to.not.include("Brand new");
    // 25 + 0 + 20 momentum + 0 age + 15 buyers = 60 (gem-v1: 65).
    expect(rf.score).to.equal(60);
    // The future-timestamp twin is NOT actionable-eligible.
    expect(G()._internal.hasCriticalEvidenceGap(rf)).to.equal(true);
  });

  it("P5: COMPLETE momentum earns its measured points; MISSING h24 is a provisional gap that collects no neutral default", () => {
    const complete = G().score(MEASURED_PAIR());
    expect(complete.dataGaps).to.not.include("momentum-h24");
    expect(complete.dataGaps).to.not.include("h6");
    expect(G()._internal.hasCriticalEvidenceGap(complete)).to.equal(false);

    const missing = MEASURED_PAIR();
    delete missing.priceChange.h24;
    const rm = G().score(missing);
    expect(rm.h24).to.equal(null);
    expect(rm.dataGaps).to.include("momentum-h24");
    expect(rm.reasons.join(" | ")).to.include(
      "Momentum unavailable — not scored",
    );
    // 25 + 0 + 0 momentum + 20 age + 15 buyers = 60 (gem-v1: 68).
    expect(rm.score).to.equal(60);
    expect(G()._internal.hasCriticalEvidenceGap(rm)).to.equal(true);
  });

  it("P6: a live-scan candidate is eligibility-complete; the Worker-snapshot path (degraded coverage) is provisional through its provenance", () => {
    // The real ingestion authorities (not mocks) decide provenance.
    const realNumeric = require("../../js/intelligence/numeric.js");
    const realIdentity = require("../../js/intelligence/asset-identity.js");
    global.W.numericIntegrity = realNumeric;
    global.W.assetIdentity = realIdentity;

    // Successful provider coverage: the live scan reports a measured
    // liquidity — the candidate is eligibility-complete when all other
    // critical axes are measured too.
    const live = G().score(MEASURED_PAIR());
    expect(G()._internal.hasCriticalEvidenceGap(live)).to.equal(false);

    // Unavailable provider coverage: the frozen Worker's discovery
    // snapshot zero-fills the missing liquidity upstream
    // (Number(x) || 0). The browser-side provenance containment marks
    // it worker-normalized; the eligibility gate treats the candidate
    // as provisional — the degraded coverage is never laundered into a
    // measured reading.
    const token = {
      address: "0x" + "1".repeat(40),
      chainId: "ethereum",
      symbol: "TEST",
      liquidity: 0, // Worker produced Number(x) || 0
      priceUsd: "1.5",
      pairAddress: "0x" + "2".repeat(40),
      volume24h: 250000,
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const pair = G().mapWorkerSnapshotToken(token);
    expect(pair).to.not.equal(null);
    expect(pair.liquidity.usd).to.equal(0);
    expect(pair.liquidity.provenance).to.equal("worker-normalized");
    const rs = G().score(pair);
    expect(rs.liq).to.equal(null);
    expect(rs.dataGaps).to.include("liquidity:worker-normalized-zero");
    expect(G()._internal.hasCriticalEvidenceGap(rs)).to.equal(true);
  });

  it("the five concepts stay separate: completeness is not the score, ranking is not the score, actionable eligibility is its own gate, and canonical confidence is the only confidence authority", () => {
    // 1 vs 2 — completeness is independent of the measured score: a
    // high score with a critical gap is still NOT eligible, and a low
    // score with complete evidence is still eligible.
    const highButIncomplete = { score: 80, dataGaps: ["liquidity"] };
    const lowButComplete = { score: 5, dataGaps: [] };
    expect(G()._internal.hasCriticalEvidenceGap(highButIncomplete)).to.equal(true);
    expect(G()._internal.hasCriticalEvidenceGap(lowButComplete)).to.equal(false);

    // 3 — ranking eligibility: a provisional (gap-carrying) candidate
    // stays VISIBLE in the presentation ordering and a missing-score
    // candidate sorts LAST without being coerced to 0 (a missing score
    // is never ranked as a measured zero).
    const keyGap = "0x" + "b".repeat(40);
    const keyMissing = "0x" + "c".repeat(40);
    const keyMeasured = "0x" + "a".repeat(40);
    const merged = G()._internal.mergeRecentGems([
      {
        pair: { chainId: "ethereum", baseToken: { address: keyGap } },
        analysis: { score: 80, dataGaps: ["liquidity"] },
        observedAt: 700,
      },
      {
        pair: { chainId: "ethereum", baseToken: { address: keyMissing } },
        analysis: undefined,
        observedAt: 600,
      },
      {
        pair: { chainId: "ethereum", baseToken: { address: keyMeasured } },
        analysis: { score: 20, dataGaps: [] },
        observedAt: 500,
      },
    ]);
    const keys = merged.map((g) => g.pair.baseToken.address);
    expect(keys).to.have.lengthOf(3); // provisional candidate NOT dropped
    expect(keys[keys.length - 1]).to.equal(keyMissing); // missing score last
    expect(keys.indexOf(keyGap)).to.be.below(keys.indexOf(keyMeasured));

    // 5 — the canonical confidence authority is frozen W.events, and
    // gems introduces NO second confidence methodology: no confidence
    // function in the module surface and no confidence field on the
    // analysis record.
    require("../../js/features/events.js"); // load the frozen canonical-confidence authority
    expect(global.W.events).to.exist;
    expect(typeof global.W.events.computeConfidence).to.equal("function");
    const exports = G();
    expect(exports.computeConfidence).to.equal(undefined);
    expect(exports.confidence).to.equal(undefined);
    const r = G().score(MEASURED_PAIR());
    expect(r).to.not.have.property("confidence");
    // score() output itself never claims confidence semantics — the
    // score is the measured heuristic only.
    expect(r.scoreVersion).to.equal("gem-v2");
  });
});

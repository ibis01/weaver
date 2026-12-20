'use strict';

// WP-02C F5 closure — unknown holder concentration is NOT measured evidence.
//
// Receipted finding F5: computeRiskAssessment() read the observation's
// holder concentration through Number(c.top10Pct). JavaScript converts
// null, undefined, "" and false to 0 (and Number(true) to 1), so an
// UNKNOWN concentration entered the risk-v1 pipeline as a MEASURED
// "top 10 hold 0.0%" reading:
//   - structurePresent was set from an unknown observation,
//   - anySignal was fabricated (an all-unknown assessment's verdict
//     flipped UNKNOWN → PASS),
//   - "never fabricate PASS from unavailable measurements" was violated.
//
// Independent execution of the published functions established (the
// reproduction this suite pins):
//   Shield unavailable + top10Pct undefined → UNKNOWN  (correct)
//   Shield unavailable + top10Pct null      → PASS     (DEFECT)
//   Shield unavailable + top10Pct ""        → PASS     (DEFECT)
//
// The authorized closure admits the concentration through the canonical
// percent-domain gate (numPercent0100 → W.numericIntegrity.parseFinite
// Number — the same contract the F4 provider adapters already enforce),
// respects the observation's concentration status, preserves legitimate
// MEASURED zeros, and leaves weights, thresholds, verdict boundaries and
// every other risk input untouched.
//
// These tests run against the REAL modules loaded by test/setup.js (no
// parser mocks). market-structure.js is required directly (setup.js does
// not preload it) so the production observation path is exercised
// end-to-end, exactly as the scanner consumes it.

const { expect } = require("chai");

describe("WP-02C F5 — unknown concentration never becomes measured evidence", () => {
  const risk = () => global.W.gems._internal.computeRiskAssessment;

  // Clean shield shape: measured, assessed, nothing flagged (mirrors the
  // F4 suite's shield fixture; liquidityLocked keeps the unlocked flag
  // out of the way so concentration evidence is the only variable).
  const CLEAN_SHIELD = () => ({
    ok: true,
    riskScore: 0,
    honeypot: false,
    ownerCanMint: false,
    liquidityLocked: true,
    sellTax: null,
    buyTax: null,
    ownerBalancePct: null,
    notAssessed: [],
  });

  const GEM = () => ({
    pair: {
      chainId: "ethereum",
      baseToken: { address: "0x" + "11".repeat(20), symbol: "T" },
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 1, h6: 2, h24: 5 },
      priceUsd: 0.5,
    },
    analysis: null,
  });

  // Observation stub whose concentration status is set exactly the way
  // the production observe() sets it for numeric values (status
  // "unknown" ⟺ top10Pct not finite). Direct-call scenarios that carry
  // a canonical numeric STRING set the measured status bucket
  // explicitly — mirroring a provider adapter that measured the value
  // (production observe() itself normalizes strings away before the
  // risk pipeline ever sees them).
  const OBS = (top10Pct, statusOverride) => ({
    concentration: {
      top10Pct,
      status:
        statusOverride !== undefined
          ? statusOverride
          : global.W.marketStructure._internal.concentrationStatus(top10Pct),
    },
    liquidity: { usd: 500000, status: "unknown" },
    flags: {},
    holderCount: null,
    source: "test",
    metrics: {},
  });

  // ── 1. The production observation path (real observe()) ─────────

  describe("production observation path (market-structure.observe)", () => {
    const MS_PATH = require.resolve("../../js/intelligence/market-structure.js");

    it("a noData shield yields an observation whose unknown concentration is NOT measured evidence (verdict UNKNOWN, structurePresent false)", () => {
      // setup.js does not preload market-structure.js — load the real
      // module the way the other gems suites do.
      if (!global.W.marketStructure) require(MS_PATH);
      const gem = GEM();
      const shield = { noData: true };
      const observation = global.W.marketStructure.observe(shield, gem.pair);
      expect(observation, "observation exists").to.not.equal(null);
      expect(observation.concentration.top10Pct).to.equal(null);
      expect(observation.concentration.status).to.equal("unknown");

      const r = risk()(gem, shield, observation, null);
      // The defect: structurePresent was fabricated from Number(null) === 0.
      expect(r.structurePresent, "structurePresent").to.equal(false);
      expect(r.verdict.key, "verdict").to.equal("unknown");
      expect(r.risk, "risk").to.equal(0);
      expect(r.flags.some((f) => /Top 10 hold/.test(f.text))).to.equal(false);
    });

    it("a measured holder concentration still flows through observe() unchanged (62.5% → concentrated)", () => {
      if (!global.W.marketStructure) require(MS_PATH);
      const shield = {
        holders: { top10Pct: 62.5, hasLockedLp: true, count: 900, source: "goplus" },
      };
      const observation = global.W.marketStructure.observe(shield, GEM().pair);
      expect(observation.concentration.top10Pct).to.equal(62.5);
      expect(observation.concentration.status).to.equal("concentrated");
      const r = risk()(GEM(), CLEAN_SHIELD(), observation, null);
      expect(r.structurePresent).to.equal(true);
      expect(
        r.flags.some((f) => f.text === "⚠️ Top 10 hold 62.5%" && f.weight === 15),
      ).to.equal(true);
    });
  });

  // ── 2. The mandate's reproduction: Shield unavailable ────────────

  describe("Shield unavailable — the published-function reproduction", () => {
    const UNKNOWN_CASES = [
      ["undefined", undefined],
      ["null", null],
      ["empty string", ""],
      ["whitespace-only string", "   "],
      ["boolean true", true],
      ["boolean false", false],
      ["array", []],
      ["object", {}],
      ["NaN", NaN],
      ["Infinity", Infinity],
      ["malformed numeric string 12abc", "12abc"],
      ["out-of-domain 150", 150],
      ["negative -5", -5],
    ];

    for (const [label, value] of UNKNOWN_CASES) {
      it(`Shield unavailable + top10Pct ${JSON.stringify(label).slice(1, -1)} → UNKNOWN (never a fabricated PASS, structurePresent false)`, () => {
        const r = risk()(GEM(), null, OBS(value), null);
        expect(r.structurePresent, "structurePresent").to.equal(false);
        expect(r.verdict.key, "verdict").to.equal("unknown");
        expect(r.risk, "risk").to.equal(0);
        expect(
          r.flags.some((f) => /Top 10 hold/.test(f.text)),
          "no concentration evidence flag",
        ).to.equal(false);
      });
    }
  });

  // ── 3. Measured zeros and measured concentrations (guards) ───────

  describe("measured values keep their meaning (methodology unchanged)", () => {
    it("a MEASURED zero concentration stays measured evidence: structurePresent true, no concentration flag, honest verdict", () => {
      // 0 (number, production shape) and "0"/"0.0" (canonical numeric
      // strings with an explicitly measured status bucket — a coherent
      // direct-call scenario; production observe() normalizes strings
      // to numbers before this pipeline).
      const cases = [
        [0, undefined],
        ["0", "distributed"],
        ["0.0", "distributed"],
      ];
      for (const [v, status] of cases) {
        const r = risk()(GEM(), CLEAN_SHIELD(), OBS(v, status), null);
        expect(r.structurePresent, `structurePresent for ${JSON.stringify(v)}`).to.equal(true);
        expect(
          r.flags.some((f) => /Top 10 hold/.test(f.text)),
          "a measured 0% is below every concentration threshold",
        ).to.equal(false);
      }
    });

    it("measured concentrations keep their exact flags and weights", () => {
      const r55 = risk()(GEM(), CLEAN_SHIELD(), OBS(55), null);
      expect(
        r55.flags.some((f) => f.text === "⚠️ Top 10 hold 55.0%" && f.weight === 15),
      ).to.equal(true);

      const r75 = risk()(GEM(), CLEAN_SHIELD(), OBS(75), null);
      expect(
        r75.flags.some((f) => f.text === "🚩 Top 10 hold 75.0%" && f.weight === 25),
      ).to.equal(true);

      // Clean numeric strings remain in-domain per the canonical contract
      // (GoPlus transports percentages as strings); the measured status
      // bucket is set explicitly for this direct-call scenario.
      const rStr = risk()(GEM(), CLEAN_SHIELD(), OBS("65", "moderate"), null);
      expect(rStr.structurePresent).to.equal(true);
      expect(
        rStr.flags.some((f) => f.text === "⚠️ Top 10 hold 65.0%" && f.weight === 15),
      ).to.equal(true);
    });
  });

  // ── 4. The observation's assessment status is respected ──────────

  it("an observation whose concentration status is 'unknown' is never overridden by a stray numeric value", () => {
    const r = risk()(GEM(), null, OBS(85, "unknown"), null);
    expect(r.structurePresent, "structurePresent").to.equal(false);
    expect(r.verdict.key, "verdict").to.equal("unknown");
    expect(
      r.flags.some((f) => /Top 10 hold/.test(f.text)),
      "no concentration evidence flag",
    ).to.equal(false);
  });

  // ── 5. The sybil-pattern consumer (second concentration site) ────

  describe("sybil-pattern consumer (young + concentrated + pumped)", () => {
    const YOUNG_PUMPED_GEM = () => {
      const g = GEM();
      g.analysis = { ageH: 3, h24: 150, liq: 500000 };
      return g;
    };

    it("unknown concentration never feeds the sybil pattern (structurePresent false, no flag)", () => {
      const r = risk()(YOUNG_PUMPED_GEM(), null, OBS(null), null);
      expect(r.structurePresent, "structurePresent").to.equal(false);
      expect(
        r.flags.some((f) => /coordinated launch/.test(f.text)),
        "no sybil flag from unknown",
      ).to.equal(false);
    });

    it("a measured ≥40% concentration keeps the sybil flag at its exact weight; a measured <40% keeps it off", () => {
      const r45 = risk()(YOUNG_PUMPED_GEM(), null, OBS(45), null);
      expect(r45.structurePresent).to.equal(true);
      expect(
        r45.flags.some(
          (f) =>
            f.text === "🚩 Young + concentrated + pumped — possible coordinated launch" &&
            f.weight === 30,
        ),
      ).to.equal(true);

      const r35 = risk()(YOUNG_PUMPED_GEM(), null, OBS(35), null);
      expect(r35.structurePresent).to.equal(true);
      expect(
        r35.flags.some((f) => /coordinated launch/.test(f.text)),
      ).to.equal(false);
    });
  });

  // ── 6. Downstream Number() sweep in the risk pipeline ────────────

  describe("downstream risk-pipeline coercions (canonical reuse, same contract)", () => {
    it("unknown owner/sell-tax/lock-duration values still add NO fabricated flags (direction preserved)", () => {
      const shield = {
        ...CLEAN_SHIELD(),
        ownerBalancePct: null,
        sellTax: null,
        lockDurationDays: null,
      };
      const r = risk()(GEM(), shield, null, null);
      expect(
        r.flags.some((f) => /Owner holds ≥5%/.test(f.text)),
      ).to.equal(false);
      expect(r.flags.some((f) => /Sell tax/.test(f.text))).to.equal(false);
      expect(r.flags.some((f) => /LP locked only/.test(f.text))).to.equal(false);
      expect(r.risk).to.equal(0);
    });

    it("malformed and boolean-typed provider numerics are unknown — never parsed as measurements", () => {
      const shield = {
        ...CLEAN_SHIELD(),
        ownerBalancePct: true, // Number(true) === 1 — below every threshold anyway
        sellTax: "12abc", // parseFloat("12abc") === 12 — the old parsers leaked this
        lockDurationDays: false,
      };
      const r = risk()(GEM(), shield, null, null);
      expect(r.flags.some((f) => /Sell tax/.test(f.text))).to.equal(false);
      expect(r.flags.some((f) => /LP locked only/.test(f.text))).to.equal(false);
      expect(r.risk).to.equal(0);
    });

    it("measured provider values keep their exact flags and weights", () => {
      const shield = {
        ...CLEAN_SHIELD(),
        ownerBalancePct: 7,
        sellTax: 12,
        lockDurationDays: 3,
      };
      const r = risk()(GEM(), shield, null, null);
      expect(r.flags.some((f) => f.text === "⚠️ Owner holds ≥5% supply" && f.weight === 20)).to.equal(true);
      expect(r.flags.some((f) => f.text === "🚩 Sell tax 12%" && f.weight === 20)).to.equal(true);
      expect(r.flags.some((f) => f.text === "⚠️ LP locked only 3d" && f.weight === 15)).to.equal(true);
    });
  });

  // ── 7. Persistence boundary (Phase 4 records) ─────────────────────

  describe("alert-record numeric boundary (defensive, production-unreachable via the completeness gate)", () => {
    it("persistMemeAlert sends an UNKNOWN liquidity as null — never a fabricated $0", async () => {
      const W = global.W;
      const savedFetch = global.fetch;
      const savedBase = W.workerBase;
      let postedBody = null;
      global.W.workerBase = "https://worker.test";
      global.fetch = async (url, init) => {
        if (String(url).includes("/meme/alert")) {
          postedBody = JSON.parse(init.body);
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        throw new Error("unexpected fetch: " + url);
      };
      try {
        const gem = GEM();
        gem.analysis = {
          opportunity: { methodologyVersion: "meme-opportunity-v1", opportunityScore: 80 },
          score: 80,
          scoreVersion: "meme-opportunity-v1",
          reasons: [],
        };
        gem.smartMoneySignal = { hasConvergence: false };
        // liquidity UNKNOWN (the F2 mapper shape for an absent value).
        gem.pair.liquidity = { usd: null, provenance: "provider-reported" };
        await W.gems._internal.persistMemeAlert(gem);
        expect(postedBody, "alert posted").to.not.equal(null);
        expect(postedBody.market.liquidityUsd, "liquidity null, never 0").to.equal(null);
        expect(postedBody.market.priceUsd).to.equal(0.5);
      } finally {
        global.fetch = savedFetch;
        global.W.workerBase = savedBase;
      }
    });
  });
});

'use strict';

// WP-02C F4 closure — provider numeric integrity (unknown != zero).
//
// Receipted finding F4 ("disclosed, not changed" in the WP-02C
// integration pass): the shield-path provider adapters normalized
// missing provider numerics through Number()/parseFloat() coercion —
// Number(null) === 0, Number("") === 0, Number("  ") === 0,
// Number(false) === 0, parseFloat("12abc") === 12 — so a MISSING
// provider measurement entered the risk-v1 inputs as a measured zero.
// That fabricated zero-tax and zero-concentration readings, produced
// unfounded "no identified risk" displays, and let incomplete evidence
// masquerade as a clean bill of health.
//
// The authorized closure routes every Gems/Shield provider numeric
// through the canonical strict parser (js/intelligence/numeric.js)
// with provider-specific valid domains, while PRESERVING the risk
// methodology: same weights, same thresholds, same confidence
// authority, and legitimate MEASURED zeros keep their meaning.
//
// These tests run against the REAL modules loaded by test/setup.js
// (no parser mocks): the production intake paths are exercised
// end-to-end through global.fetch stubs.

const { expect } = require("chai");

describe("WP-02C F4 — provider numeric integrity (unknown != zero)", () => {
  // ── 1. The strict parser family (canonical authority reused) ──

  describe("strict parse family", () => {
    const S = () => global.W.securityAdapters._internal;

    const REJECTED = [
      ["null", null],
      ["undefined", undefined],
      ["empty string", ""],
      ["whitespace-only string", "   "],
      ["whitespace string with padding", "\n\t "],
      ["boolean true", true],
      ["boolean false", false],
      ["array", []],
      ["object", {}],
      ["NaN", NaN],
      ["Infinity", Infinity],
      ["-Infinity", -Infinity],
      ["malformed numeric string 12abc", "12abc"],
      ["malformed numeric string 1e", "1e"],
      ["malformed numeric string 1.2.3", "1.2.3"],
      ["hex-ish junk", "0xzz"],
    ];

    for (const [label, value] of REJECTED) {
      it(`numStrict rejects ${label} → null (never 0)`, () => {
        expect(S().numStrict(value), label).to.equal(null);
      });
    }

    it("numStrict preserves legitimate measured zeros and finite numbers", () => {
      expect(S().numStrict(0)).to.equal(0);
      expect(S().numStrict("0")).to.equal(0);
      expect(S().numStrict("0.0")).to.equal(0);
      expect(S().numStrict("42")).to.equal(42);
      expect(S().numStrict(1.5)).to.equal(1.5);
      expect(S().numStrict("-3")).to.equal(-3);
    });

    it("numFraction01 enforces the [0,1] domain (out-of-domain is null, never clamped)", () => {
      expect(S().numFraction01("0")).to.equal(0);
      expect(S().numFraction01("1")).to.equal(1);
      expect(S().numFraction01("0.42")).to.equal(0.42);
      // 2 = 200% of supply — invalid provider data, not a clampable value.
      expect(S().numFraction01("2")).to.equal(null);
      expect(S().numFraction01(-0.5)).to.equal(null);
      // booleans are rejected even though Number(false) === 0
      expect(S().numFraction01(false)).to.equal(null);
      expect(S().numFraction01(true)).to.equal(null);
    });

    it("numPercent0100 enforces the [0,100] domain", () => {
      expect(S().numPercent0100(0)).to.equal(0);
      expect(S().numPercent0100(100)).to.equal(100);
      expect(S().numPercent0100("12")).to.equal(12);
      expect(S().numPercent0100(101)).to.equal(null);
      expect(S().numPercent0100(-1)).to.equal(null);
      expect(S().numPercent0100("12abc")).to.equal(null);
    });
  });

  // ── 2. Provider adapters through the real fetch boundary ──

  describe("GoPlus adapter (units: fractions of supply)", () => {
    const ADDR = "0x" + "ab".repeat(20);
    let savedFetch;

    beforeEach(() => {
      savedFetch = global.fetch;
    });
    afterEach(() => {
      global.fetch = savedFetch;
      global.W.store.clearAll();
    });

    const goplusResponse = (entry) => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 1, result: { [ADDR.toLowerCase()]: entry } }),
    });

    it("a MISSING tax/owner/top10 measurement arrives as null — never a fabricated 0%", async () => {
      global.fetch = async () =>
        goplusResponse({ is_honeypot: "0", sell_tax: null, buy_tax: null });
      const r = await global.W.securityAdapters.fromGoPlus("ethereum", ADDR);
      expect(r.ok).to.equal(true);
      expect(r.buyTax).to.equal(null);
      expect(r.sellTax).to.equal(null);
      expect(r.ownerBalancePct).to.equal(null);
      expect(r.top10Pct).to.equal(null);
    });

    it("a MEASURED zero tax stays 0 (legitimate zero preserved, units ×100)", async () => {
      global.fetch = async () =>
        goplusResponse({ buy_tax: "0", sell_tax: 0, owner_percent: "0", top_10_holder_rate: 0 });
      const r = await global.W.securityAdapters.fromGoPlus("ethereum", ADDR);
      expect(r.buyTax).to.equal(0);
      expect(r.sellTax).to.equal(0);
      expect(r.ownerBalancePct).to.equal(0);
      expect(r.top10Pct).to.equal(0);
    });

    it("measured fractions convert to percent with the documented unit (\"0.05\" → 5%)", async () => {
      global.fetch = async () =>
        goplusResponse({
          buy_tax: "0.05",
          sell_tax: "0.08",
          owner_percent: "0.10",
          top_10_holder_rate: "0.42",
        });
      const r = await global.W.securityAdapters.fromGoPlus("ethereum", ADDR);
      expect(r.buyTax).to.equal(5);
      expect(r.sellTax).to.equal(8);
      expect(r.ownerBalancePct).to.equal(10);
      expect(r.top10Pct).to.equal(42);
    });

    it("out-of-domain and malformed values are unknown, not clamped or parsed", async () => {
      global.fetch = async () =>
        goplusResponse({
          buy_tax: "2", // 200% — invalid
          sell_tax: "12abc", // malformed
          owner_percent: true, // Number(true) === 1 would have passed the old parser
          top_10_holder_rate: [],
        });
      const r = await global.W.securityAdapters.fromGoPlus("ethereum", ADDR);
      expect(r.buyTax).to.equal(null);
      expect(r.sellTax).to.equal(null);
      expect(r.ownerBalancePct).to.equal(null);
      expect(r.top10Pct).to.equal(null);
    });
  });

  describe("RugCheck adapter (creatorBalance fraction, topHoldersPercent percent)", () => {
    const MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    let savedFetch;

    beforeEach(() => {
      savedFetch = global.fetch;
    });
    afterEach(() => {
      global.fetch = savedFetch;
      global.W.store.clearAll();
    });

    const rugcheckResponse = (body) => ({
      ok: true,
      status: 200,
      json: async () => body,
    });

    it("missing creator balance / top-holders / score arrive as null — never 0", async () => {
      global.fetch = async () => rugcheckResponse({ risks: [] });
      const r = await global.W.securityAdapters.fromRugCheck("solana", MINT);
      expect(r.ok).to.equal(true);
      expect(r.ownerBalancePct).to.equal(null);
      expect(r.top10Pct).to.equal(null);
      expect(r.providerScore).to.equal(null);
    });

    it("measured zeros stay 0 with the correct units (creatorBalance ×100, topHoldersPercent as-is)", async () => {
      global.fetch = async () =>
        rugcheckResponse({ creatorBalance: 0, topHoldersPercent: 0, score: 0, risks: [] });
      const r = await global.W.securityAdapters.fromRugCheck("solana", MINT);
      expect(r.ownerBalancePct).to.equal(0);
      expect(r.top10Pct).to.equal(0);
      expect(r.providerScore).to.equal(0);
    });

    it("measured values keep their documented units (0.12 fraction → 12%, 55% stays 55)", async () => {
      global.fetch = async () =>
        rugcheckResponse({ creatorBalance: "0.12", topHoldersPercent: 55, score: 7, risks: [] });
      const r = await global.W.securityAdapters.fromRugCheck("solana", MINT);
      expect(r.ownerBalancePct).to.equal(12);
      expect(r.top10Pct).to.equal(55);
      expect(r.providerScore).to.equal(7);
    });

    it("out-of-domain values are unknown (creatorBalance 2, topHoldersPercent 150)", async () => {
      global.fetch = async () =>
        rugcheckResponse({ creatorBalance: 2, topHoldersPercent: 150, risks: [] });
      const r = await global.W.securityAdapters.fromRugCheck("solana", MINT);
      expect(r.ownerBalancePct).to.equal(null);
      expect(r.top10Pct).to.equal(null);
    });
  });

  describe("honeypot.is adapter (simulation taxes are percents)", () => {
    const ADDR = "0x" + "cd".repeat(20);
    let savedFetch;

    beforeEach(() => {
      savedFetch = global.fetch;
    });
    afterEach(() => {
      global.fetch = savedFetch;
      global.W.store.clearAll();
    });

    const honeypotResponse = (body) => ({
      ok: true,
      status: 200,
      json: async () => body,
    });

    it("a missing simulation result is unknown: taxes null + simulation gap declared — never 0%", async () => {
      global.fetch = async () => honeypotResponse({ simulationSuccess: false });
      const r = await global.W.securityAdapters.fromHoneypotIs("ethereum", ADDR);
      expect(r.ok).to.equal(true);
      expect(r.buyTax).to.equal(null);
      expect(r.sellTax).to.equal(null);
      expect(r.notAssessed).to.include("simulation");
    });

    it("measured zero taxes stay 0; measured taxes keep percent units (as-is)", async () => {
      global.fetch = async () =>
        honeypotResponse({
          simulationSuccess: true,
          simulationResult: { buyTax: 0, sellTax: 12 },
        });
      const r = await global.W.securityAdapters.fromHoneypotIs("ethereum", ADDR);
      expect(r.buyTax).to.equal(0);
      expect(r.sellTax).to.equal(12);
    });

    it("malformed and out-of-domain taxes are unknown", async () => {
      global.fetch = async () =>
        honeypotResponse({
          simulationSuccess: true,
          simulationResult: { buyTax: "30%", sellTax: 101 },
        });
      const r = await global.W.securityAdapters.fromHoneypotIs("ethereum", ADDR);
      expect(r.buyTax).to.equal(null);
      expect(r.sellTax).to.equal(null);
    });
  });

  // ── 3. Merged assessments never launder unknown into zero ──

  describe("merged assessment", () => {
    it("an all-unknown tax set merges to null (not 0) and zero from one provider still merges as measured 0 when it wins", () => {
      const merge = global.W.securityAdapters._internal.mergeAssessments;
      const allUnknown = merge([
        { source: "goplus", ok: true, buyTax: null, sellTax: null, top10Pct: null, ownerBalancePct: null, notAssessed: [], rawFlags: [] },
        { source: "honeypot", ok: true, buyTax: null, sellTax: null, top10Pct: null, ownerBalancePct: null, notAssessed: ["simulation"], rawFlags: [] },
      ]);
      expect(allUnknown.buyTax).to.equal(null);
      expect(allUnknown.sellTax).to.equal(null);

      const withMeasuredZero = merge([
        { source: "goplus", ok: true, buyTax: 0, sellTax: 0, top10Pct: null, ownerBalancePct: null, notAssessed: [], rawFlags: [] },
        { source: "honeypot", ok: true, buyTax: null, sellTax: null, top10Pct: null, ownerBalancePct: null, notAssessed: ["simulation"], rawFlags: [] },
      ]);
      // A measured zero is an observation — it survives the merge.
      expect(withMeasuredZero.buyTax).to.equal(0);
      expect(withMeasuredZero.sellTax).to.equal(0);
    });
  });

  // ── 4. Downstream risk-v1 inputs: unknown never fabricates ──

  describe("downstream risk assessment (weights and thresholds unchanged)", () => {
    const R = global.W.gems._internal.computeRiskAssessment;

    const GEM = () => ({
      pair: {
        chainId: "ethereum",
        baseToken: { address: "0x" + "11".repeat(20), symbol: "T" },
        liquidity: { usd: 500000 },
        volume: { h24: 250000 },
        pairCreatedAt: Date.now() - 48 * 3600 * 1000,
        priceChange: { h1: 1, h6: 2, h24: 5 },
      },
      analysis: null,
    });

    it("an unknown sell tax adds NO tax flag and NO fabricated 'safe' conclusion (weight preserved for measured >10%)", () => {
      const g = GEM();
      const unknownTax = R(
        g,
        { ok: true, riskScore: 0, sellTax: null, buyTax: null, ownerBalancePct: null, notAssessed: [], honeypot: false, ownerCanMint: false, liquidityLocked: true },
        null,
        null,
      );
      const texts = unknownTax.flags.map((f) => f.text).join(" | ");
      expect(texts).to.not.include("Sell tax");
      expect(texts).to.not.include("Buy tax");
      expect(unknownTax.risk).to.equal(0);

      const measuredHigh = R(
        g,
        { ok: true, riskScore: 0, sellTax: 12, buyTax: null, ownerBalancePct: null, notAssessed: [], honeypot: false, ownerCanMint: false, liquidityLocked: true },
        null,
        null,
      );
      // The measured path keeps its exact weight — methodology unchanged.
      expect(measuredHigh.flags.some((f) => /Sell tax 12%/.test(f.text))).to.equal(true);
      expect(measuredHigh.risk).to.equal(20); // RISK_WEIGHTS.highSellTax
    });

    it("an unknown owner concentration adds NO 'owner retains supply' flag; a measured ≥5% keeps its weight", () => {
      const g = GEM();
      const unknown = R(
        g,
        { ok: true, riskScore: 0, sellTax: null, ownerBalancePct: null, notAssessed: [], honeypot: false, ownerCanMint: false, liquidityLocked: true },
        null,
        null,
      );
      expect(unknown.flags.some((f) => /Owner holds ≥5%/.test(f.text))).to.equal(false);

      const measured = R(
        g,
        { ok: true, riskScore: 0, sellTax: null, ownerBalancePct: 7, notAssessed: [], honeypot: false, ownerCanMint: false, liquidityLocked: true },
        null,
        null,
      );
      expect(measured.flags.some((f) => /Owner holds ≥5%/.test(f.text))).to.equal(true);
      expect(measured.risk).to.equal(20); // RISK_WEIGHTS.ownerRetainsSupply
    });

    it("unknown provider values cannot inflate actionable eligibility: the incomplete twin stays provisional", () => {
      // Same shape as the eligibility suite: an unknown tax/owner set
      // must not let a candidate look evidence-complete.
      const G = global.W.gems;
      const pair = () => ({
        chainId: "ethereum",
        liquidity: { usd: null }, // the F2 mapper shape for an absent provider value
        volume: { h24: 250000 },
        pairCreatedAt: Date.now() - 48 * 3600 * 1000,
        priceChange: { h1: 3, h6: 5, h24: 30 },
      });
      const r = G.score(pair());
      // F2 closure: {usd: null} is UNKNOWN — no fabricated micro-liquidity
      // reading, no measured-zero branch, the gap is declared.
      expect(r.dataGaps).to.include("liquidity");
      expect(r.dataGaps).to.include("volume-ratio:liquidity-unmeasured");
      expect(r.reasons.join(" | ")).to.not.include("Micro liquidity");
      expect(G._internal.hasCriticalEvidenceGap(r)).to.equal(true);
    });

    it("the F2 twin: a MEASURED zero liquidity keeps its real rug evidence (unknown != zero, in both directions)", () => {
      const G = global.W.gems;
      const pair = {
        chainId: "ethereum",
        liquidity: { usd: 0, provenance: "provider-reported" }, // measured zero
        volume: { h24: 0 },
        pairCreatedAt: Date.now() - 48 * 3600 * 1000,
        priceChange: { h1: 3, h6: 5, h24: 30 },
      };
      const r = G.score(pair);
      expect(r.dataGaps).to.not.include("liquidity");
      expect(r.reasons.join(" | ")).to.include("Micro liquidity");
    });
  });

  // ── 5. Unknown survives cache reload / serialization / evidence ──

  describe("persistence survival (cache reload, JSON round-trip)", () => {
    it("unknown nulls survive JSON serialization and localStorage-shaped round-trips as null — never revived as 0", () => {
      const S = global.W.securityAdapters._internal;
      const assessment = {
        buyTax: S.numFraction01(null),
        sellTax: S.numPercent0100("12abc"),
        top10Pct: null,
        holderCount: null,
        score: null,
      };
      const round = JSON.parse(JSON.stringify(assessment));
      expect(round.buyTax).to.equal(null);
      expect(round.sellTax).to.equal(null);
      expect(round.top10Pct).to.equal(null);
      expect(round.holderCount).to.equal(null);
      expect(round.score).to.equal(null);
      // Re-parsing through the strict family does not revive them either.
      expect(S.numStrict(round.buyTax)).to.equal(null);
      expect(S.numPercent0100(round.sellTax)).to.equal(null);
    });

    it("the shield cache preserves unknowns across a store round-trip", () => {
      global.W.store.clearAll();
      const payload = { assessment: { buyTax: null, holderCount: null }, timestamp: Date.now() };
      global.W.store.set("shield_ethereum_0xabc", payload);
      const back = global.W.store.get("shield_ethereum_0xabc", null);
      expect(back.assessment.buyTax).to.equal(null);
      expect(back.assessment.holderCount).to.equal(null);
      global.W.store.clearAll();
    });
  });
});

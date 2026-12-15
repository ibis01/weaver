// WP-01E regression fixtures — numeric integrity (scenarios 1-9).
// Contract: unknown != zero; genuine zero is preserved; domain
// violations are null, never clamped or coerced.
// Baseline defect class (reproduced on fdb85c82): Number(null)===0,
// Number("")===0, Number(false)===0 and `|| 0` zero-filling in
// cf-worker/index.js:386,443 and js/features/gems.js:1581-1589.
const { expect } = require("chai");

// The frozen scorer is loaded here (not in setup.js) so the ingestion
// fixtures can assert end-to-end honesty without touching methodology.
require("../../js/intelligence/meme-contracts.js");
require("../../js/intelligence/meme-opportunity.js");

const N = W.numericIntegrity;

describe("WP-01B numeric integrity — strict parsing", () => {
  it("S1: null numeric input parses to null (not 0)", () => {
    expect(N.parseFiniteNumber(null)).to.equal(null);
    expect(N.parseNonNegativeNumber(null)).to.equal(null);
    expect(N.parsePositiveNumber(null)).to.equal(null);
  });

  it("S2: undefined numeric input parses to null (not 0)", () => {
    expect(N.parseFiniteNumber(undefined)).to.equal(null);
    expect(N.parseNonNegativeNumber(undefined)).to.equal(null);
  });

  it("S3: empty numeric strings parse to null (baseline Number('')===0)", () => {
    expect(N.parseFiniteNumber("")).to.equal(null);
    expect(N.parseNonNegativeNumber("")).to.equal(null);
  });

  it("S4: whitespace-only strings parse to null", () => {
    expect(N.parseFiniteNumber("   ")).to.equal(null);
    expect(N.parseFiniteNumber("\t\n")).to.equal(null);
  });

  it("S5: boolean numeric input parses to null (baseline Number(false)===0)", () => {
    expect(N.parseFiniteNumber(false)).to.equal(null);
    expect(N.parseFiniteNumber(true)).to.equal(null);
    expect(N.parseNonNegativeInteger(true)).to.equal(null);
  });

  it("S6: NaN and Infinity parse to null", () => {
    expect(N.parseFiniteNumber(NaN)).to.equal(null);
    expect(N.parseFiniteNumber(Infinity)).to.equal(null);
    expect(N.parseFiniteNumber(-Infinity)).to.equal(null);
    expect(N.parseFiniteNumber("Infinity")).to.equal(null);
    expect(N.parseFiniteNumber("NaN")).to.equal(null);
  });

  it("S7: a genuine zero is preserved in non-negative domains", () => {
    expect(N.parseNonNegativeNumber(0)).to.equal(0);
    expect(N.parseNonNegativeNumber("0")).to.equal(0);
    expect(N.parseNonNegativeInteger(0)).to.equal(0);
    // A pool with a real $0 liquidity is a zero observation, not a
    // missing one — the two must be distinguishable by callers via
    // the admission contract (quality observed vs missing).
  });

  it("S8: negative prices are rejected, not clamped", () => {
    expect(N.parsePositiveNumber(-5)).to.equal(null);
    expect(N.parsePositiveNumber(0)).to.equal(null);
    expect(N.parsePositiveNumber("-1e-9")).to.equal(null);
    expect(N.parsePositiveNumber(0.0000001)).to.equal(0.0000001);
  });

  it("S9: a valid negative price change is an observation, not an error", () => {
    expect(N.parseSignedNumber(-30.5)).to.equal(-30.5);
    expect(N.parseSignedNumber("−100%".replace("−", "-").replace("%", ""))).to.equal(-100);
    expect(N.parseSignedNumber("-12abc")).to.equal(null);
  });

  it("integer transaction counts reject fractional and non-numeric junk", () => {
    expect(N.parseNonNegativeInteger(12)).to.equal(12);
    expect(N.parseNonNegativeInteger("12")).to.equal(12);
    expect(N.parseNonNegativeInteger(12.5)).to.equal(null);
    expect(N.parseNonNegativeInteger(-1)).to.equal(null);
    expect(N.parseNonNegativeInteger("1e3")).to.equal(1000);
  });

  it("confidence values are bounded [0,1] and out-of-range is invalid, not clamped", () => {
    expect(N.parseUnitInterval(0)).to.equal(0);
    expect(N.parseUnitInterval(1)).to.equal(1);
    expect(N.parseUnitInterval(0.7)).to.equal(0.7);
    expect(N.parseUnitInterval(1.2)).to.equal(null);
    expect(N.parseUnitInterval(-0.1)).to.equal(null);
  });

  it("tri-state flags recognize GoPlus '1'/'0' encodings and keep unknown unknown", () => {
    expect(N.parseTriStateFlag(true)).to.equal(true);
    expect(N.parseTriStateFlag("1")).to.equal(true);
    expect(N.parseTriStateFlag(1)).to.equal(true);
    expect(N.parseTriStateFlag(false)).to.equal(false);
    expect(N.parseTriStateFlag("0")).to.equal(false);
    expect(N.parseTriStateFlag("true")).to.equal(null);
    expect(N.parseTriStateFlag(undefined)).to.equal(null);
    expect(N.parseTriStateFlag(null)).to.equal(null);
    // Missing evidence must not equal safety: unknown stays null.
  });

  it("timestamps reject future-dated values beyond clock-skew tolerance", () => {
    const now = 1_800_000_000_000;
    expect(N.parseTimestampMs(now - 1000, { now })).to.equal(now - 1000);
    expect(N.parseTimestampMs(now + 4 * 60 * 1000, { now })).to.equal(
      now + 4 * 60 * 1000,
    ); // within skew tolerance
    expect(N.parseTimestampMs(now + 3600 * 1000, { now })).to.equal(null);
    expect(N.parseTimestampMs(-5, { now })).to.equal(null);
    // Real wall clock: 60s in the future is within skew tolerance.
    const realNow = Date.now();
    expect(N.parseTimestampMs(realNow + 60 * 1000)).to.equal(realNow + 60 * 1000);
  });
});

describe("WP-01B — gems worker-snapshot ingestion repair", () => {
  const map = () =>
    W.gems && typeof W.gems.mapWorkerSnapshotToken === "function"
      ? W.gems.mapWorkerSnapshotToken
      : null;

  it("exposes the pure ingestion mapper", () => {
    expect(map()).to.be.a("function");
  });

  it("missing market fields stay null — the 12h fabricated token age is removed", () => {
    const pair = map()({
      address: "0x" + "a".repeat(40),
      chainId: "ethereum",
      symbol: "TEST",
      priceUsd: "0.001",
      liquidity: 250000,
      // volume24h, priceChange, pairCreatedAt all missing
    });
    expect(pair.pairCreatedAt).to.equal(null); // was: Date.now() - 12*3600000
    expect(pair.volume.h24).to.equal(null); // was: 0
    expect(pair.priceChange).to.deep.equal({ h1: null, h6: null, h24: null });
    expect(pair.priceUsd).to.equal(0.001);
    expect(pair.liquidity.usd).to.equal(250000);
  });

  it("fabricated inputs no longer reach the frozen scorer", () => {
    // End-to-end honesty: the mapper output feeds meme-opportunity-v1.
    // With honest nulls the scorer must report insufficient data for
    // momentum instead of a fabricated 50-baseline.
    const pair = map()({
      address: "0x" + "b".repeat(40),
      chainId: "ethereum",
      symbol: "HONEST",
      priceUsd: 1,
      liquidity: { usd: 200000 },
      volume: { h24: null },
      priceChange: { h1: null, h6: null, h24: null },
      pairCreatedAt: null,
    });
    const assessment = W.memeOpportunity.analyze(
      { ...pair, volume: { h24: pair.volume.h24 }, liquidity: { usd: pair.liquidity.usd } },
      {},
    );
    // scoreMomentum over all-null inputs is null → opportunity is
    // computed from the remaining honest components only.
    expect(assessment.breakdown.momentum).to.equal(null);
    expect(assessment.methodologyVersion).to.equal("meme-opportunity-v1"); // untouched
  });

  it("tokens without a chain are skipped, not defaulted to ethereum", () => {
    expect(map()({ address: "0x" + "c".repeat(40), symbol: "NOCHAIN" })).to.equal(null);
    expect(map()({ chainId: "ethereum" })).to.equal(null);
  });

  it("invalid prices and negative liquidity are rejected at ingestion", () => {
    const pair = map()({
      address: "0x" + "d".repeat(40),
      chainId: "ethereum",
      priceUsd: 0,
      liquidity: -5,
    });
    expect(pair.priceUsd).to.equal(null);
    expect(pair.liquidity.usd).to.equal(null);
  });

  it("valid snapshots still produce working pairs (no regression)", () => {
    const now = Date.now();
    const pair = map()({
      address: "0xABCDEF" + "0".repeat(34),
      chainId: "ethereum",
      symbol: "REAL",
      priceUsd: "0.25",
      liquidity: 300000,
      volume24h: 90000,
      priceChange: { h1: 2.5, h6: -1.5, h24: 12 },
      pairCreatedAt: now - 7200000,
      pairAddress: "0x" + "e".repeat(40),
      sources: ["dex-boosts", "dex-market-pair"],
    });
    expect(pair.priceUsd).to.equal(0.25);
    expect(pair.volume.h24).to.equal(90000);
    expect(pair.priceChange.h24).to.equal(12);
    expect(pair.pairCreatedAt).to.equal(now - 7200000);
    expect(pair.identity).to.be.an("object");
    expect(pair.identity.assetId).to.equal(
      "eip155:1/erc20:0xabcdef" + "0".repeat(34),
    );
  });
});

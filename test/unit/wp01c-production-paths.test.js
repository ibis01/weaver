// test/unit/wp01c-production-paths.test.js
//
// WP-01C — Production Evidence Admission and Integrity (2026-12-15).
//
// Regression matrix for the 18 mandatory production-path scenarios.
// Every test exercises REAL application modules (journal → calibration,
// gems ingestion → market-structure admission → observations store,
// events collector → evidence builder, shield evidence registry,
// decision-engine context) — passing helper-module tests alone is
// explicitly NOT sufficient for this milestone.
//
// Scenarios covered (§4 of the WP-01C brief):
//   1  identical tickers, different contracts
//   2  identical contract addresses, different chains
//   3  EVM address case normalization
//   4  case-sensitive non-EVM identifiers
//   5  missing chain identity
//   6  unresolvable legacy calibration records
//   7  future timestamps outside tolerance
//   8  future timestamps within tolerance
//   9  missing observation timestamps
//   10 cache retrieval without freshness renewal
//   11 genuine observed zero
//   12 ambiguous upstream zero
//   13 missing provider values
//   14 invalid observations rejected before persistence
//   15 valid observations admitted through real application entry points
//   16 provenance preserved through storage and retrieval
//   17 missing security evidence not interpreted as verified safety
//   18 historical evaluation protected against future observations

const { expect } = require("chai");

// Force-fresh loads of the production modules this suite exercises.
// setup.js already loads the WP-01 canonical modules into global.W.
const observationsPath = require.resolve("../../js/storage/observations.js");
const marketStructurePath =
  require.resolve("../../js/intelligence/market-structure.js");
const eventsPath = require.resolve("../../js/intelligence/events.js");
const schemasPath = require.resolve("../../js/api/schemas.js");
const journalPath = require.resolve("../../js/features/journal.js");

delete require.cache[observationsPath];
require(observationsPath);
delete require.cache[marketStructurePath];
require(marketStructurePath);
delete require.cache[eventsPath];
require(eventsPath);
delete require.cache[schemasPath];
require(schemasPath);
delete require.cache[journalPath];
require(journalPath);
// Production consumer under test in scenario 17.
require("../../js/features/token-analysis.js");

const A = global.W.assetIdentity;
const T = global.W.temporalIntegrity;
const ADM = global.W.evidenceAdmission;
// Real production module references, captured before any scenario
// installs scoped mocks; restored in beforeEach so every scenario
// starts from the genuine application code.
const REAL_JOURNAL = global.W.journal;
const REAL_SHIELD = global.W.shield;

// ── Fixtures ─────────────────────────────────────────────────────
// Distinct public contract addresses used purely as test data.
const CONTRACT_A = "0x" + "a".repeat(40); // lowercase EVM address
// Uppercase (checksummed-style) spelling of the SAME address — EVM
// addresses are case-insensitive and normalize to lowercase.
const CONTRACT_A_CHECKSUMMED = "0x" + "A".repeat(40);
const CONTRACT_B = "0x" + "b".repeat(40); // different contract, same ticker
const CONTRACT_B_CHECKSUMMED = "0xBbCdEf1234567890123456789012345678901234";
const SOL_MINT_A = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL_MINT_A_CASE_VARIANT = "EPjFWdD5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAIR_ADDR = "0x" + "c".repeat(40);
const ASSET_A = {
  chainId: "eip155:1",
  assetId: `eip155:1/erc20:${CONTRACT_A}`,
  address: CONTRACT_A,
  symbol: "PEPE",
};
const ASSET_B = {
  chainId: "eip155:1",
  assetId: `eip155:1/erc20:${CONTRACT_B}`,
  address: CONTRACT_B,
  symbol: "PEPE",
};

const T0 = 1_700_000_000_000; // fixed evaluation clock
const SKEW = T.CLOCK_SKEW_TOLERANCE_MS;

describe("WP-01C production evidence paths", () => {
  beforeEach(() => {
    global.W.store.clearAll();
    global.W.gems._internal.resetShieldCache();
    // Restore the real production modules for every scenario.
    global.W.journal = REAL_JOURNAL;
    global.W.shield = REAL_SHIELD;
  });

  // ── Shared helpers ─────────────────────────────────────────────

  function journalDecision(overrides = {}) {
    const d = {
      asset: "PEPE",
      action: "Buy",
      amount: 1,
      price: 0.0001,
      reasoning: "fixture decision",
      confidence: 0.7,
      horizon: "Short-term",
      timestamp: new Date(T0).toISOString(),
      chainId: "ethereum",
      contractAddress: CONTRACT_A_CHECKSUMMED,
      _outcome: 1,
      ...overrides,
    };
    if (d.noIdentity) {
      delete d.noIdentity;
      delete d.chainId;
      delete d.contractAddress;
      return d;
    }
    delete d.noIdentity;
    // Mirror what journal.create persists: the canonical identity is
    // resolved at entry time from chain + contract address. A record
    // with a contract but no chain carries NO identity (scenario 5).
    if (d.chainId && d.contractAddress && d.assetIdentity === undefined) {
      d.assetIdentity = {
        chainId: "eip155:1",
        assetId: `eip155:1/erc20:${CONTRACT_A}`,
        address: CONTRACT_A,
        symbol: "PEPE",
      };
    }
    return d;
  }

  // ── 1. Identical tickers, different contracts ──────────────────
  it("1. identical tickers on different contracts never cross-contaminate calibration", () => {
    global.W.journal = { all: () => global.W.store.get("j", []) };
    global.W.decisionReplay = {
      evaluate: (d) => ({
        outcome: d._outcome === 1 ? "successful" : "unsuccessful",
      }),
    };
    // Twelve decisions all belonging to contract A (same "PEPE" ticker).
    const rows = [];
    for (let i = 0; i < 12; i++) rows.push(journalDecision());
    global.W.store.set("j", rows);

    // Calibration for contract B — same ticker, DIFFERENT contract.
    const rB = global.W.calibration.forAsset(ASSET_B, () => 2, { now: T0 });
    expect(rB.sampleSize).to.equal(0);
    expect(rB.score).to.be.null;
    expect(rB.reason).to.equal("insufficient_data");
    expect(rB.quarantined).to.equal(12);

    // The same decisions DO calibrate contract A.
    const rA = global.W.calibration.forAsset(ASSET_A, () => 2, { now: T0 });
    expect(rA.sampleSize).to.equal(12);
    expect(rA.score).to.be.a("number");
  });

  // ── 2. Identical contract addresses, different chains ─────────
  it("2. the same contract address on two chains is two different assets", () => {
    // Identity level: canonical identity differs across chains.
    const eth = A.createAssetIdentity({
      chainId: "ethereum",
      address: CONTRACT_A,
    });
    const bsc = A.createAssetIdentity({ chainId: "bsc", address: CONTRACT_A });
    expect(eth.assetId).to.equal(`eip155:1/erc20:${CONTRACT_A}`);
    expect(bsc.assetId).to.equal(`eip155:56/erc20:${CONTRACT_A}`);
    expect(A.sameAsset(eth, bsc)).to.equal(false);

    // Security-evidence registry level: a record remembered for the
    // ethereum contract is NOT served for the bsc contract.
    const sample = { riskScore: 40, scoreVersion: "shield-evm-v1" };
    global.W.shield.rememberEvidence(
      { address: CONTRACT_A, chain: "ethereum", symbol: "PEPE" },
      sample,
      { now: T0 },
    );
    const fromEth = global.W.shield.getEvidence({
      address: CONTRACT_A,
      chain: "ethereum",
    });
    const fromBsc = global.W.shield.getEvidence({
      address: CONTRACT_A,
      chain: "bsc",
    });
    expect(fromEth).to.not.equal(null);
    expect(fromBsc).to.equal(null);
    expect(fromEth.assetId).to.equal(`eip155:1/erc20:${CONTRACT_A}`);
  });

  // ── 3. EVM address case normalization ──────────────────────────
  it("3. EVM addresses normalize: checksummed input matches lowercase identity", () => {
    // Journal accepts a checksummed contract address at the entry form.
    const d = journalDecision();
    const ok = global.W.journal.create(d);
    expect(ok).to.not.equal(null);
    // The stored identity is canonical (lowercase 0x-hex).
    expect(ok.assetIdentity.assetId).to.equal(ASSET_A.assetId);
    expect(ok.contractAddress).to.equal(CONTRACT_A);

    // Calibration requested with the lowercase form matches the
    // checksummed-input decision.
    global.W.journal = { all: () => [ok] };
    global.W.decisionReplay = {
      evaluate: (d2) => ({
        outcome: d2._outcome === 1 ? "successful" : "unsuccessful",
      }),
    };
    const r = global.W.calibration.forAsset(ASSET_A, () => 2, { now: T0 });
    expect(r.sampleSize).to.equal(1);
    expect(r.reason).to.equal("insufficient_data"); // 1 < minimum, but matched
    expect(r.quarantined).to.equal(0);
  });

  // ── 4. Case-sensitive non-EVM identifiers ──────────────────────
  it("4. Solana base58 identifiers are case-sensitive: a case variant is a different mint", () => {
    const mintA = A.createAssetIdentity({
      chainId: "solana",
      address: SOL_MINT_A,
      symbol: "PEPE",
    });
    const mintVariant = A.createAssetIdentity({
      chainId: "solana",
      address: SOL_MINT_A_CASE_VARIANT,
      symbol: "PEPE",
    });
    // The case-variant address parses (base58 alphabet) and is a
    // DISTINCT identity — never lowercased into the same asset.
    expect(mintA).to.not.equal(null);
    expect(mintVariant).to.not.equal(null);
    expect(mintA.assetId).to.not.equal(mintVariant.assetId);
    expect(mintA.assetReference).to.equal(SOL_MINT_A); // case preserved
    expect(A.sameAsset(mintA, mintVariant)).to.equal(false);
  });

  // ── 5. Missing chain identity ──────────────────────────────────
  it("5. a decision with a contract but no chain stays unresolved and is never guessed", () => {
    // Journal: address without a chain resolves to null identity —
    // the chain is not inferred (invariant: no default chain).
    const d = journalDecision({ chainId: undefined });
    const saved = global.W.journal.create(d);
    expect(saved.assetIdentity).to.equal(null);
    expect(saved.contractAddress === null || typeof saved.contractAddress === "string").to.equal(true);

    // Calibration cannot associate it — no chain-qualified identity.
    global.W.journal = { all: () => [saved] };
    const r = global.W.calibration.forAsset(ASSET_A, () => 2, { now: T0 });
    expect(r.sampleSize).to.equal(0);
    expect(r.quarantined).to.equal(1);
  });

  // ── 6. Unresolvable legacy calibration records ────────────────
  it("6. legacy ticker-only records are quarantined, counted, and never associated", () => {
    global.W.journal = { all: () => global.W.store.get("j", []) };
    // Twelve legacy records: ticker only, no identity fields at all.
    const rows = [];
    for (let i = 0; i < 12; i++) rows.push(journalDecision({ noIdentity: true }));
    global.W.store.set("j", rows);

    const r = global.W.calibration.forAsset(ASSET_A, () => 2, { now: T0 });
    expect(r.score).to.be.null;
    expect(r.sampleSize).to.equal(0);
    expect(r.quarantined).to.equal(12);
    expect(r.reason).to.equal("insufficient_data");
  });

  // ── 7. Future timestamps outside tolerance ─────────────────────
  it("7. future timestamps beyond tolerance are rejected, never rewritten", () => {
    // Observation store: beyond-tolerance future → rejected outright.
    const farFuture = Date.now() + 60 * 60 * 1000;
    expect(
      global.W.observations.record("ethereum", CONTRACT_A, {
        observedAt: farFuture,
        holderCount: 10,
      }),
    ).to.equal(false);
    expect(global.W.observations.history("ethereum", CONTRACT_A)).to.have.length(0);

    // Market-structure admission: an assessment carrying an impossible
    // (future) provider observation time yields observedAt null — the
    // observation cannot enter a time series.
    const obs = global.W.marketStructure.observe(
      {
        observedAt: farFuture,
        flags: {},
        holders: { count: 5, top10Pct: 10, source: "goplus-evm" },
      },
      { chainId: "ethereum", baseToken: { address: CONTRACT_A }, liquidity: { usd: 5 } },
      { now: Date.now() },
    );
    expect(obs.observedAt).to.equal(null);

    // Events collector: a future provider timestamp is REJECTED.
    // WP-01E supersedes the previous expectation here: the WP-01C
    // behavior admitted a future-dated event as an unknown-time
    // signal — converting an invalid timestamp into a missing one,
    // which the WP-01E acceptance findings (A01) explicitly forbid
    // ("Do not convert invalid timestamps into missing timestamps";
    // "Timestamp beyond permitted future tolerance: reject or
    // quarantine"). The event is now rejected outright and the
    // rejection is observable in the bounded trace.
    const raw = {
      type: "PRICE_MOVE",
      title: "future-dated event",
      source: "fixture",
      timestamp: new Date(farFuture).toISOString(),
      chainId: "eip155:1",
      contractAddress: CONTRACT_A,
      symbol: "PEPE",
    };
    const signal = global.W.events.normalize(raw, "PRICE_MOVE");
    expect(signal).to.equal(null);
    const counters = global.W.events.rejectionCounters();
    expect(counters.futureTimestamp).to.be.at.least(1);
    const trace = global.W.events.rejectionTrace();
    const entry = trace.find(
      (t) => t.reason === "future" && t.symbol === "PEPE",
    );
    expect(entry).to.be.an("object");
    expect(entry.reportedTimestamp).to.equal(new Date(farFuture).toISOString());
  });

  // ── 8. Future timestamps within tolerance ──────────────────────
  it("8. clock drift within tolerance is preserved, not clamped", () => {
    const now = Date.now();
    const withinTolerance = now + 60 * 1000; // 1 minute ahead, < 5 min skew
    const ok = global.W.observations.record(
      "ethereum",
      CONTRACT_A,
      { observedAt: withinTolerance, holderCount: 10 },
      { now },
    );
    expect(ok).to.equal(true);
    const h = global.W.observations.history("ethereum", CONTRACT_A, { now });
    expect(h).to.have.length(1);
    expect(h[0].observedAt).to.equal(withinTolerance);

    // Market-structure admission keeps the drift value exactly.
    const obs = global.W.marketStructure.observe(
      { flags: {}, holders: { count: 5, top10Pct: 10, source: "goplus-evm" } },
      { chainId: "ethereum", baseToken: { address: CONTRACT_A }, liquidity: { usd: 5 } },
      { now: withinTolerance },
    );
    expect(obs.observedAt).to.equal(withinTolerance);
    expect(obs.receivedAt).to.be.at.least(withinTolerance - 1000);
  });

  // ── 9. Missing observation timestamps ──────────────────────────
  it("9. missing observation timestamps stay null — receipt time never substitutes", () => {
    // Canonical signal creation (the exact admission the events
    // collector calls): no provider timestamp → timestamp null.
    const signal = global.W.intelligence.create.signal({
      type: "PRICE_MOVE",
      source: "fixture",
      assetId: {
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        symbol: "PEPE",
        coingeckoId: null,
        name: "PEPE",
      },
      // no timestamp at all
      receivedAt: T0,
      rawData: { title: "no provider time" },
      metadata: {},
    });
    expect(signal).to.not.equal(null);
    expect(signal.timestamp).to.equal(null);
    expect(signal.receivedAt).to.equal(T0);

    // Evidence built from it: freshness is UNKNOWN (null), the record
    // is incomplete, and confidence is null — never a fabricated 100%.
    const evidence = global.W.evidence.build(signal, {
      corroborationCount: 1,
    });
    expect(evidence.dataFreshness).to.equal(null);
    expect(evidence.observedAtKnown).to.equal(false);
    expect(evidence.confidence).to.equal(null);
    expect(evidence.incomplete).to.equal(true);
    expect(evidence.reasoning.join(" ")).to.include("Freshness: unknown");

    // The observation store rejects a metric observation with no
    // observation time (nothing is persisted; nothing is backfilled).
    expect(
      global.W.observations.record("ethereum", CONTRACT_A, {
        holderCount: 10,
      }),
    ).to.equal(false);
    expect(global.W.observations.history("ethereum", CONTRACT_A)).to.have.length(0);
  });

  // ── 10. Cache retrieval without freshness renewal ──────────────
  it("10. cache retrieval preserves the original sample time and evidence age", () => {
    // Shield evidence registry: a record remembered at T0 keeps T0 as
    // its observation time even when the cache is served again later;
    // receipt time is tracked separately.
    const assessment = { riskScore: 30, scoreVersion: "shield-evm-v1" };
    global.W.shield.rememberEvidence(
      { address: CONTRACT_A, chain: "ethereum", symbol: "PEPE", observedAt: T0 },
      assessment,
      { now: T0 + 1000 },
    );
    // Cache hit re-remembered later — the caller passes the ORIGINAL
    // cache-entry time (production does this via getCachedShieldEntry).
    global.W.shield.rememberEvidence(
      { address: CONTRACT_A, chain: "ethereum", symbol: "PEPE", observedAt: T0 },
      assessment,
      { now: T0 + 60000 },
    );
    const rec = global.W.shield.getEvidence({
      address: CONTRACT_A,
      chain: "ethereum",
    });
    expect(rec.observedAt).to.equal(T0);
    expect(rec.observedAtKnown).to.equal(true);
    expect(rec.receivedAt).to.equal(T0 + 60000);

    // Market-structure observation built FROM a cached entry (5 minutes
    // after the fetch): the sample time is the cache-entry time, not
    // the retrieval wall clock.
    const obs = global.W.marketStructure.observe(
      { flags: {}, holders: { count: 5, top10Pct: 10, source: "goplus-evm" } },
      { chainId: "ethereum", baseToken: { address: CONTRACT_A }, liquidity: { usd: 5 } },
      { now: T0 },
    );
    expect(obs.observedAt).to.equal(T0);

    // Persisted observations: history returns stored times unchanged.
    // (Recent sample times — the 2h retention window applies.)
    const sampleTime = Date.now() - 60000;
    global.W.observations.record(
      "ethereum",
      CONTRACT_A,
      { observedAt: sampleTime, receivedAt: sampleTime, holderCount: 10 },
      { now: sampleTime },
    );
    const h = global.W.observations.history("ethereum", CONTRACT_A, {
      now: sampleTime + 3600000,
    });
    // 1h later, still inside the 2h retention: same observedAt, same
    // receivedAt — no freshness renewal on read.
    expect(h[0].observedAt).to.equal(sampleTime);
    expect(h[0].receivedAt).to.equal(sampleTime);
  });

  // ── 11. Genuine observed zero ──────────────────────────────────
  it("11. a genuinely observed zero is preserved as observed", () => {
    // Admission contract directly: provider-reported zero liquidity.
    const admitted = ADM.admitObservation({
      assetId: ASSET_A.assetId,
      metric: "market_structure.liquidity.usd",
      value: 0,
      valueKind: "nonNegative",
      unit: "usd",
      source: "dexscreener",
      methodologyVersion: "market-structure-v1",
      observedAt: T0,
      receivedAt: T0,
      valueProvenance: "provider-reported",
    });
    expect(admitted.ok).to.equal(true);
    expect(admitted.observation.value).to.equal(0);
    expect(admitted.observation.quality).to.equal("observed");

    // Production path: market-structure observes a zero-liquidity pair
    // WITHOUT worker-normalized provenance → quality observed.
    const obs = global.W.marketStructure.observe(
      { flags: {}, holders: { count: 5, top10Pct: 10, source: "goplus-evm" } },
      {
        chainId: "ethereum",
        baseToken: { address: CONTRACT_A },
        liquidity: { usd: 0 },
      },
      { now: T0 },
    );
    expect(obs.liquidity.usd).to.equal(0);
    expect(obs.metrics.liquidityUsd.value).to.equal(0);
    expect(obs.metrics.liquidityUsd.quality).to.equal("observed");
    expect(obs.metrics.liquidityUsd.valueProvenance).to.equal("provider-reported");
  });

  // ── 12. Ambiguous upstream zero ────────────────────────────────
  it("12. an ambiguous upstream zero is contained as unverified, never verified evidence", () => {
    // The Worker discovery payload substitutes zero for missing
    // liquidity (cf-worker/index.js `Number(x) || 0`). The browser
    // ingestion boundary marks the provenance.
    const pair = global.W.gems.mapWorkerSnapshotToken({
      address: CONTRACT_A,
      chainId: "ethereum",
      symbol: "PEPE",
      liquidity: 0, // worker-normalized: missing became 0 upstream
      priceUsd: "0.01",
      sources: ["worker-snapshot"],
    });
    expect(pair.liquidity.usd).to.equal(0);
    expect(pair.liquidity.provenance).to.equal("worker-normalized");

    // Production admission: quality "unverified" — the value is kept,
    // but it must not pass as a verified market observation.
    const obs = global.W.marketStructure.observe(
      { flags: {}, holders: { count: 5, top10Pct: 10, source: "goplus-evm" } },
      pair,
      { now: T0 },
    );
    expect(obs.metrics.liquidityUsd.value).to.equal(0);
    expect(obs.metrics.liquidityUsd.quality).to.equal("unverified");
    expect(obs.metrics.liquidityUsd.valueProvenance).to.equal("worker-normalized");

    // Admission contract level: the same rule for any caller.
    const admitted = ADM.admitObservation({
      metric: "m",
      value: 0,
      valueKind: "nonNegative",
      source: "worker",
      methodologyVersion: "m1",
      valueProvenance: "worker-normalized",
    });
    expect(admitted.observation.quality).to.equal("unverified");
  });

  // ── 13. Missing provider values ────────────────────────────────
  it("13. missing provider values stay missing (null), not zero", () => {
    const pair = global.W.gems.mapWorkerSnapshotToken({
      address: CONTRACT_A,
      chainId: "ethereum",
      symbol: "PEPE",
      // liquidity field ABSENT in the worker payload
      priceUsd: null,
      volume24h: null,
      sources: ["worker-snapshot"],
    });
    expect(pair.liquidity.usd).to.equal(null);
    expect(pair.priceUsd).to.equal(null);
    expect(pair.volume.h24).to.equal(null);

    const obs = global.W.marketStructure.observe(
      { flags: {}, holders: { count: null, top10Pct: null, source: "unavailable" } },
      pair,
      { now: T0 },
    );
    expect(obs.metrics.liquidityUsd.value).to.equal(null);
    expect(obs.metrics.liquidityUsd.quality).to.equal("missing");
    expect(obs.metrics.holderCount.quality).to.equal("missing");
  });

  // ── 14. Invalid observations rejected before persistence ──────
  it("14. invalid observations are rejected before persistence", () => {
    const now = Date.now();
    // Non-finite metric payloads are rejected by the store.
    expect(
      global.W.observations.record("ethereum", CONTRACT_A, {
        observedAt: now,
        holderCount: "not-a-number",
      }),
    ).to.equal(false);
    expect(
      global.W.observations.record("ethereum", CONTRACT_A, {
        observedAt: now,
        liquidity: { usd: Number.NaN },
      }),
    ).to.equal(false);
    expect(global.W.observations.history("ethereum", CONTRACT_A)).to.have.length(0);

    // Admission contract: out-of-domain values are quality "invalid"
    // with value null — never laundered into a plausible number.
    const negative = ADM.admitObservation({
      metric: "m",
      value: -5,
      valueKind: "nonNegative",
      source: "s",
      methodologyVersion: "m1",
    });
    expect(negative.ok).to.equal(true);
    expect(negative.observation.value).to.equal(null);
    expect(negative.observation.quality).to.equal("invalid");

    // Out-of-domain price: zero/negative is not a price.
    const price = ADM.admitObservation({
      metric: "price.usd",
      value: 0,
      valueKind: "price",
      source: "s",
      methodologyVersion: "m1",
    });
    expect(price.observation.value).to.equal(null);
    expect(price.observation.quality).to.equal("invalid");
  });

  // ── 15. Valid observations through real application entry points ──
  it("15. valid observations flow through the real gems scan → admission → store path", async () => {
    const originalFetch = global.fetch;
    const originalUi = global.W.ui;
    const originalShieldCheck = global.W.shield.check;
    const root = document.createElement("div");
    root.innerHTML = `
      <select id="g-min"><option value="0" selected>0</option></select>
      <select id="g-chain"><option value="" selected>All</option></select>
      <input type="checkbox" id="g-hide-risk">
      <div id="g-stats"></div>
      <div id="g-body"></div>
    `;
    document.body.appendChild(root);
    global.W.ui = {
      spinner: () => "<div>loading</div>",
      empty: (_i, m) => `<div>${m}</div>`,
      toast: () => {},
    };
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes("token-boosts")) {
        return {
          ok: true,
          json: async () => [
            { tokenAddress: CONTRACT_A, totalBoosts: 5 },
          ],
        };
      }
      if (u.includes("token-profiles")) return { ok: true, json: async () => [] };
      if (u.includes("/latest/dex/tokens/")) {
        return {
          ok: true,
          json: async () => ({
            pairs: [
              {
                chainId: "ethereum",
                baseToken: {
                  address: CONTRACT_A,
                  symbol: "PEPE",
                  name: "PEPE token",
                },
                liquidity: { usd: 61000 },
                volume: { h24: 78000 },
                priceChange: { h1: 5, h6: 5, h24: 15 },
                pairCreatedAt: T0 - 20 * 3600 * 1000,
                priceUsd: "0.01",
                url: "https://dexscreener.com/test",
                pairAddress: PAIR_ADDR,
              },
            ],
          }),
        };
      }
      throw new Error("Unexpected fetch: " + u);
    };
    global.W.shield.check = async () => ({
      riskScore: 10,
      riskLevel: ["🟢 No identified risk indicators", "no-identified-risk"],
      scoreVersion: "shield-evm-v1",
      flags: { isHoneypot: false, isMintable: false },
      holders: {
        count: 241,
        top10: [],
        top10Pct: 51.2,
        lpCount: 3,
        lockedLpCount: 2,
        hasLockedLp: true,
        source: "goplus-evm",
      },
    });

    try {
      await global.W.gems.scan(root);
      await new Promise((r) => setTimeout(r, 30));

      const history = global.W.observations.history("ethereum", CONTRACT_A);
      expect(history).to.have.length(1);
      const stored = history[0];
      // Canonical identity attached by the production ingestion path.
      expect(stored.assetId).to.equal(ASSET_A.assetId);
      expect(stored.poolId).to.equal(`eip155:1/pool:${PAIR_ADDR}`);
      // Canonical per-metric admission records are present with full
      // provenance (identity, value, unit, source, timestamps, quality,
      // methodology version).
      expect(stored.metrics).to.be.an("object");
      const liq = stored.metrics.liquidityUsd;
      expect(liq.assetId).to.equal(ASSET_A.assetId);
      expect(liq.value).to.equal(61000);
      expect(liq.unit).to.equal("usd");
      expect(liq.source).to.equal("dexscreener");
      expect(liq.quality).to.equal("observed");
      expect(liq.methodologyVersion).to.equal("market-structure-v1");
      expect(liq.observedAt).to.equal(stored.observedAt);
      expect(liq.receivedAt).to.equal(stored.receivedAt);
      expect(stored.admissionContract).to.equal(ADM.VERSION);
    } finally {
      global.fetch = originalFetch;
      global.W.ui = originalUi;
      if (originalShieldCheck !== undefined) {
        global.W.shield.check = originalShieldCheck;
      }
      root.remove();
    }
  });

  // ── 16. Provenance preserved through storage and retrieval ─────
  it("16. provenance survives storage and retrieval unchanged", () => {
    const now = Date.now();
    const sampleTime = now - 5000;
    const observation = global.W.marketStructure.observe(
      {
        flags: { isHoneypot: false },
        holders: {
          count: 241,
          top10Pct: 51.2,
          lpCount: 3,
          lockedLpCount: 2,
          hasLockedLp: true,
          source: "goplus-evm",
        },
      },
      {
        chainId: "ethereum",
        baseToken: { address: CONTRACT_A, symbol: "PEPE" },
        liquidity: { usd: 61000 },
        url: "https://dexscreener.com/test",
      },
      { now: sampleTime },
    );
    const ok = global.W.observations.record(
      "ethereum",
      CONTRACT_A,
      observation,
      { now: sampleTime },
    );
    expect(ok).to.equal(true);

    const h = global.W.observations.history("ethereum", CONTRACT_A, { now });
    expect(h).to.have.length(1);
    const got = h[0];
    expect(got.observedAt).to.equal(sampleTime);
    expect(got.receivedAt).to.equal(sampleTime);
    expect(got.source).to.equal("goplus-evm");
    expect(got.methodologyVersion).to.equal("market-structure-v1");
    expect(got.assetId).to.equal(ASSET_A.assetId);
    // The admitted metric record carries the full provenance tuple.
    const m = got.metrics.holderCount;
    expect(m.value).to.equal(241);
    expect(m.unit).to.equal("count");
    expect(m.source).to.equal("goplus-evm");
    expect(m.sourceReference).to.equal("goplus:holders");
    expect(m.observedAt).to.equal(sampleTime);
    expect(m.receivedAt).to.equal(sampleTime);
    expect(m.quality).to.equal("observed");
    expect(m.methodologyVersion).to.equal("market-structure-v1");
    expect(m.valueProvenance).to.equal("provider-reported");
    expect(m.admissionContract).to.equal(ADM.VERSION);
  });

  // ── 17. Missing security evidence ≠ verified safety ────────────
  it("17. security evidence without a risk score is never interpreted as verified safety", async () => {
    // Registry level: a record remembered without any risk score is
    // preserved (so its existence is auditable)…
    global.W.shield.rememberEvidence(
      { address: CONTRACT_A, chain: "ethereum", symbol: "PEPE", observedAt: T0 },
      { scoreVersion: "shield-evm-v1" }, // no riskScore field at all
      { now: T0 },
    );
    const rec = global.W.shield.getEvidence({
      address: CONTRACT_A,
      chain: "ethereum",
    });
    expect(rec).to.not.equal(null);
    expect(rec.riskScore).to.equal(undefined);
    expect(rec.observedAtKnown).to.equal(true);

    // …and the production consumer (token-analysis security domain)
    // treats it as UNVERIFIED with score null, never as a 100/100
    // "safe" reading.
    const origApi = global.W.api;
    const origTech = global.W.technicalAnalysis;
    const origEvents = global.W.events;
    const origShield = global.W.shield;
    const origUnified = global.W.unifiedVerdict;
    const origUi = global.W.ui;
    const origTr = global.W.trackRecord;
    global.W.api = {
      coin: async () => {
        throw new Error("offline");
      },
      search: async () => {
        throw new Error("offline");
      },
    };
    global.W.technicalAnalysis = {
      analyze: async () => ({
        bias: "bullish",
        score: 55,
        confidence: 60,
        multiTimeframe: { timeframeAlignment: 3 },
      }),
    };
    global.W.events = { collectEvents: async () => [] };
    global.W.shield = { CHAINS: {}, getEvidence: async () => rec };
    global.W.unifiedVerdict = { compose: () => null };
    global.W.ui = {
      spinner: () => "<div>loading</div>",
      toast: () => {},
      evidenceDrawer: { open: () => {} },
    };
    global.W.trackRecord = null;
    try {
      const result = await global.W.tokenAnalysis.analyze("PEPE", {});
      const security = result.evidenceDomains && result.evidenceDomains.security;
      expect(security).to.be.an("object");
      expect(security.status).to.equal("unverified");
      expect(security.score).to.equal(null);
      expect(security.reasons.join(" ")).to.include(
        "not interpreted as verified safety",
      );
    } finally {
      global.W.api = origApi;
      global.W.technicalAnalysis = origTech;
      global.W.events = origEvents;
      global.W.shield = origShield;
      global.W.unifiedVerdict = origUnified;
      global.W.ui = origUi;
      global.W.trackRecord = origTr;
    }
  });

  // ── 18. Historical evaluation protected against future data ────
  it("18. historical evaluation cannot consume future observations", () => {
    // Freshness evaluated AT a historical clock: a timestamp dated
    // after that clock earns no freshness credit (0), and one dated
    // before it decays normally — evaluation time is explicit.
    expect(
      global.W.intelligence.computeFreshness(T0 + 3600 * 1000, "PRICE_MOVE", T0),
    ).to.equal(0);
    const fresh = global.W.intelligence.computeFreshness(
      T0 - 60 * 1000,
      "PRICE_MOVE",
      T0,
    );
    expect(fresh).to.be.above(0);

    // Temporal module: future observations beyond tolerance are 0;
    // within tolerance they are treated as current drift (1).
    expect(T.computeFreshnessAt(T0 + 3600 * 1000, 600 * 1000, T0)).to.equal(0);
    expect(T.computeFreshnessAt(T0 + 60 * 1000, 600 * 1000, T0)).to.equal(1);

    // Admission: an observation whose observedAt lies in the future of
    // the evaluation clock beyond the tolerance is REJECTED outright.
    const rejected = ADM.admitObservation({
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "s",
      methodologyVersion: "m1",
      observedAt: T0 + 3600 * 1000,
      receivedAt: T0,
    }, { now: T0, evaluatedAt: T0 });
    expect(rejected.ok).to.equal(false);
    expect(rejected.errors.join(" ")).to.include("observedAt:future");

    // Store level: the future observation cannot enter the series the
    // historical evaluation would read (see scenario 7) — nothing to
    // consume. The evidence builder evaluated at a historical clock
    // never reports a future record as fresh:
    const futureSignal = global.W.intelligence.create.signal({
      type: "PRICE_MOVE",
      source: "fixture",
      assetId: {
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        symbol: "PEPE",
        coingeckoId: null,
        name: "PEPE",
      },
      timestamp: T0 + 3600 * 1000,
      receivedAt: T0,
      rawData: { title: "future price move" },
      metadata: {},
    });
    const evidence = global.W.evidence.build(futureSignal, {
      corroborationCount: 1,
      evaluatedAt: T0, // historical evaluation clock
    });
    expect(evidence.freshness).to.equal(0);
  });

  // ── Decision-engine context association (C.1 production path) ──
  it("decision-engine associates journal decisions by canonical identity and quarantines the rest", () => {
    const weekAgo = Date.now() - 2 * 86400000;
    const matched = {
      asset: "PEPE",
      confidence: 0.8,
      timestamp: new Date(weekAgo).toISOString(),
      assetIdentity: { chainId: "eip155:1", assetId: ASSET_A.assetId, address: CONTRACT_A, symbol: "PEPE" },
    };
    const legacy = {
      asset: "PEPE", // same ticker, no identity — legacy record
      confidence: 0.99,
      timestamp: new Date(weekAgo).toISOString(),
    };
    const otherContract = {
      asset: "PEPE",
      confidence: 0.1,
      timestamp: new Date(weekAgo).toISOString(),
      assetIdentity: { chainId: "eip155:1", assetId: ASSET_B.assetId, address: CONTRACT_B, symbol: "PEPE" },
    };
    const ctx = global.W.decisionEngine.computePersonalContext(
      {
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        symbol: "PEPE",
        coingeckoId: null,
        name: "PEPE",
      },
      [], // portfolio
      [], // watchlist
      [], // theses
      [matched, legacy, otherContract],
      null, // behavior
      {}, // settings
    );
    expect(ctx.recentDecisions).to.equal(1);
    expect(ctx.quarantinedDecisions).to.equal(2);
    // decisionConfidence comes ONLY from the canonically matched decision.
    expect(ctx.decisionConfidence).to.equal(0.8);
  });
});

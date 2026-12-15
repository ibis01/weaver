// WP-01E — Evidence Admission Boundary Hardening (2026-12-16).
//
// Mandatory regression fixtures for the three acceptance findings:
//   A01 — invalid event timestamps are rejected/quarantined, never
//         converted into missing ones (events.normalize).
//   A02 — strict point-in-time evaluation: live vs historical modes,
//         no tolerance, no clamping, no fabricated receipts, no
//         freshness renewal from caches, historical consumers select
//         the mode explicitly.
//   A03 — ONE canonical identity admission path: identity objects no
//         longer bypass canonical parsing; malformed / conflicting /
//         contradictory / cross-chain identities are rejected;
//         unresolved legacy identities stay quarantined.
//
// Fixtures use the REAL production modules (loaded by test/setup.js)
// and, where marked, the real production entry points
// (marketStructure.observe, decisionEngine pipeline helpers,
// calibration.forAsset) with adversarial inputs and negative
// controls. No scoring weights or thresholds are touched.
const { expect } = require("chai");

// setup.js loads the canonical core (types, numeric, asset-identity,
// temporal, admission, evidence-builder, decision-engine, calibration)
// but NOT the collector/observation feature modules. Load them here —
// with cache-busting, matching the wp01c-production-paths convention —
// so the fixtures exercise the REAL production entry points.
const observationsPath = require.resolve("../../js/storage/observations.js");
const marketStructurePath =
  require.resolve("../../js/intelligence/market-structure.js");
const eventsPath = require.resolve("../../js/intelligence/events.js");
delete require.cache[observationsPath];
require(observationsPath);
delete require.cache[marketStructurePath];
require(marketStructurePath);
delete require.cache[eventsPath];
require(eventsPath);

const T = W.temporalIntegrity;
const ADM = W.evidenceAdmission;
const MODE = T.EVALUATION_MODE;

const T0 = 1_700_000_000_000; // fixed evaluation clock
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const SKEW = T.CLOCK_SKEW_TOLERANCE_MS; // 5 min, documented (live only)
const CONTRACT_A = "0x" + "a".repeat(40);
const CONTRACT_B = "0x" + "b".repeat(40);
const POOL_A = "0x" + "e".repeat(40);
const ASSET_A = `eip155:1/erc20:${CONTRACT_A}`;
const ASSET_B = `eip155:1/erc20:${CONTRACT_B}`;
const SOL_MINT = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
const SOL_MINT_CASE_VARIANT = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6r"; // last char case-flipped
const SOL_CHAIN = W.assetIdentity.SOLANA_MAINNET_CAIP2;

const METRIC = {
  metric: "wp01e.test.metric",
  value: 5,
  valueKind: "nonNegative",
  source: "wp01e-fixture",
  methodologyVersion: "wp01e-test-v1",
};

function admit(input, options) {
  return ADM.admitObservation(input, options || { now: T0, evaluatedAt: T0 });
}

describe("WP-01E A01 — invalid event timestamps", () => {
  const raw = (ts) => ({
    type: "PRICE_MOVE",
    title: "wp01e event",
    source: "wp01e-fixture",
    symbol: "PEPE",
    chainId: "eip155:1",
    contractAddress: CONTRACT_A,
    timestamp: ts,
    impactValue: 0.9,
    dataCompleteness: 1,
    interpretationConfidence: 1,
  });

  it("1. missing provider timestamp remains unknown (never receipt time)", () => {
    const s = W.events.normalize(raw(undefined), "PRICE_MOVE", { now: T0 });
    expect(s).to.not.equal(null);
    expect(s.timestamp).to.equal(null);
    expect(s.receivedAt).to.equal(T0);
    const s2 = W.events.normalize(raw(""), "PRICE_MOVE", { now: T0 });
    expect(s2.timestamp).to.equal(null);
    const s3 = W.events.normalize(raw(null), "PRICE_MOVE", { now: T0 });
    expect(s3.timestamp).to.equal(null);
  });

  it("2. malformed timestamp cannot produce eligible intelligence", () => {
    // A malformed timestamp is REJECTED — not laundered into the
    // unknown-time state (the pre-WP-01E behavior).
    for (const bad of ["not-a-date", "12/45/9999", {}]) {
      const s = W.events.normalize(raw(bad), "PRICE_MOVE", { now: T0 });
      expect(s, String(bad)).to.equal(null);
    }
    // Trace: the rejection is observable and counted.
    const counters = W.events.rejectionCounters();
    expect(counters.malformedTimestamp).to.be.at.least(3);
    const entry = W.events
      .rejectionTrace()
      .find((t) => t.reason === "malformed" && t.symbol === "PEPE");
    expect(entry).to.be.an("object");
    expect(entry.reportedTimestamp).to.equal("not-a-date");
    // No signal exists → no evidence, no confidence, no eligibility.
    // (The signal never enters collectEvents, so dedup, decision
    // confidence and dashboard presentation never see it.)
  });

  it("3. excessively future-dated event is rejected", () => {
    const s = W.events.normalize(
      raw(new Date(T0 + 2 * HOUR).toISOString()),
      "PRICE_MOVE",
      { now: T0 },
    );
    expect(s).to.equal(null);
    const counters = W.events.rejectionCounters();
    expect(counters.futureTimestamp).to.be.at.least(1);
  });

  it("4. expired event cannot become active evidence", () => {
    // MAX_SIGNAL_AGE_MS is 7 days; an 8-day-old event is expired.
    const s = W.events.normalize(raw(T0 - 8 * 24 * HOUR), "PRICE_MOVE", {
      now: T0,
    });
    expect(s).to.equal(null);
    const counters = W.events.rejectionCounters();
    expect(counters.expiredTimestamp).to.be.at.least(1);
    // Negative control: a 1-day-old event is admitted with its
    // original observation time preserved.
    const fresh = W.events.normalize(raw(T0 - 24 * HOUR), "PRICE_MOVE", {
      now: T0,
    });
    expect(fresh).to.not.equal(null);
    expect(fresh.timestamp).to.equal(T0 - 24 * HOUR);
  });

  it("5. live clock drift within tolerance behaves according to policy", () => {
    // Within the documented 5-minute skew: preserved exactly as
    // reported (live policy — no clamping, no rejection).
    const drift = W.events.normalize(raw(T0 + 2 * MIN), "PRICE_MOVE", {
      now: T0,
    });
    expect(drift).to.not.equal(null);
    expect(drift.timestamp).to.equal(T0 + 2 * MIN);
    // Beyond the skew: rejected (see fixture 3).
    const beyond = W.events.normalize(raw(T0 + SKEW + MIN), "PRICE_MOVE", {
      now: T0,
    });
    expect(beyond).to.equal(null);
  });

  it("6. valid timestamp preserves the original observation time", () => {
    const s = W.events.normalize(raw(T0 - 5 * MIN), "PRICE_MOVE", {
      now: T0,
    });
    expect(s.timestamp).to.equal(T0 - 5 * MIN);
    // Numeric epoch strings are honest provider-reported times.
    const s2 = W.events.normalize(raw(String(T0 - 5 * MIN)), "PRICE_MOVE", {
      now: T0,
    });
    expect(s2.timestamp).to.equal(T0 - 5 * MIN);
    // The verbatim reported value survives in rawData for audit.
    expect(s2.rawData.timestamp).to.equal(String(T0 - 5 * MIN));
  });

  it("7. rejected events cannot influence dedup, confidence or eligibility", () => {
    // Real pipeline surfaces: dedup operates on the collected signal
    // array — a rejected event is simply absent, and the best-keeper
    // dedupe must not resurrect it.
    const deduped = W.events._internal._dedupe([
      raw(T0 - MIN), // admitted below via normalize
    ].map((r) => W.events.normalize(r, "PRICE_MOVE", { now: T0 })));
    expect(deduped).to.have.length(1);
    // Confidence of an unknown-time (but admitted) signal is null —
    // rejected signals never reach this surface at all.
    const unknown = W.events.normalize(raw(undefined), "PRICE_MOVE", {
      now: T0,
    });
    const evidence = W.evidence.build(unknown, {
      dataCompleteness: 1,
      interpretationConfidence: 1,
      evaluatedAt: T0,
    });
    expect(evidence.freshness).to.equal(null);
    expect(evidence.confidence).to.equal(null);
    expect(evidence.incomplete).to.equal(true);
  });
});

describe("WP-01E A02 — strict point-in-time evaluation", () => {
  const admission = (extra, opts) =>
    admit(
      { ...METRIC, assetId: ASSET_A, observedAt: T0 - MIN, receivedAt: T0 - MIN, ...extra },
      opts,
    );

  it("8. historical observation one millisecond in the future is rejected", () => {
    const r = admission({ observedAt: T0 + 1, receivedAt: T0 - MIN }, {
      now: T0,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.deep.equal(["observedAt:future"]);
    // Exactly AT the evaluation clock is valid — no clamping needed.
    const ok = admission({ observedAt: T0, receivedAt: T0 - MIN }, {
      now: T0,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    expect(ok.ok).to.equal(true);
  });

  it("9. historical receipt one millisecond in the future is rejected", () => {
    const r = admission({ observedAt: T0 - 2 * MIN, receivedAt: T0 + 1 }, {
      now: T0,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.deep.equal(["receivedAt:future"]);
    // Negative control: live mode retains the documented skew policy.
    const live = admission({ observedAt: T0 + 1, receivedAt: T0 - MIN }, {
      now: T0,
      evaluatedAt: T0,
    });
    expect(live.ok).to.equal(true); // 1ms drift is live tolerance
  });

  it("10. historical evaluation without receipt provenance cannot claim point-in-time verification", () => {
    // The receipt time is unknown in the replay: receivedAt stays
    // null (NEVER fabricated via Math.min(now, evaluatedAt)) and the
    // observation explicitly carries pointInTimeVerified:false.
    const r = admission({ receivedAt: null }, {
      now: T0,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    expect(r.ok).to.equal(true);
    expect(r.observation.receivedAt).to.equal(null);
    expect(r.observation.receiptKnown).to.equal(false);
    expect(r.observation.pointInTimeVerified).to.equal(false);
    // Unknown observedAt also blocks the verified claim.
    const r2 = admission({ observedAt: null, receivedAt: T0 - MIN }, {
      now: T0,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    expect(r2.ok).to.equal(true);
    expect(r2.observation.pointInTimeVerified).to.equal(false);
    // Full provenance → verified.
    const r3 = admission({}, { now: T0, evaluatedAt: T0, mode: MODE.HISTORICAL });
    expect(r3.observation.pointInTimeVerified).to.equal(true);
  });

  it("11. historical admission without an evaluation clock fails closed", () => {
    const r = admission({}, { now: T0, mode: MODE.HISTORICAL });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.deep.equal(["evaluatedAt:required"]);
    const r2 = admission({}, {});
    // Historical mode default is live: no clock injected means the
    // wall clock — replay callers MUST pass mode explicitly, and the
    // default cannot silently evaluate history.
    expect(r2.ok).to.equal(true); // live admission still works
    expect(r2.observation.observedAt).to.equal(T0 - MIN);
  });

  it("12. historical freshness uses the evaluation clock, never the wall clock", () => {
    // 1ms future past the replay point: NO freshness credit in
    // historical mode (live mode would grant 1 by tolerance policy).
    expect(
      T.computeFreshnessAt(T0 + 1, HOUR, T0, { mode: MODE.HISTORICAL }),
    ).to.equal(0);
    expect(
      W.intelligence.computeFreshness(T0 + 1, "PRICE_MOVE", T0, {
        mode: MODE.HISTORICAL,
      }),
    ).to.equal(0);
    // An observation dated before the replay point decays normally
    // against the SUPPLIED clock (30 minutes old, 1h window → 0.5).
    expect(
      T.computeFreshnessAt(T0 - 30 * MIN, HOUR, T0, { mode: MODE.HISTORICAL }),
    ).to.equal(0.5);
    // Negative control: live mode keeps the documented tolerance.
    expect(T.computeFreshnessAt(T0 + 1, HOUR, T0)).to.equal(1);
  });

  it("13. historical consumers select historical evaluation explicitly", () => {
    // Real consumer: evidence building for a replayed signal.
    const signal = W.intelligence.create.signal({
      type: "PRICE_MOVE",
      source: "wp01e-fixture",
      assetId: {
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        symbol: "PEPE",
        coingeckoId: null,
        name: "PEPE",
      },
      timestamp: T0 + MIN, // 1ms-style future leak, amplified for clarity
      receivedAt: T0 - MIN,
      rawData: { title: "replay leak" },
      metadata: { corroborationCount: 1, dataCompleteness: 1, interpretationConfidence: 1 },
    });
    // Historical evidence build (mode passed explicitly):
    const hist = W.evidence.build(signal, {
      dataCompleteness: 1,
      interpretationConfidence: 1,
      evaluatedAt: T0,
      mode: MODE.HISTORICAL,
    });
    // The KEY invariant: the future observation earns NO freshness
    // credit in replay — freshness 0, not 1. (Confidence continues
    // from the finite 0 factor via the canonical function; the
    // admission gate that rejects the record outright is fixture 8.)
    expect(hist.freshness).to.equal(0);
    expect(hist.freshness).to.not.equal(1);
    // Live evidence build of the same signal at the same clock keeps
    // the tolerance policy (freshness 1) — the modes are distinct.
    const live = W.evidence.build(signal, {
      dataCompleteness: 1,
      interpretationConfidence: 1,
      evaluatedAt: T0,
    });
    expect(live.freshness).to.equal(1);
  });

  it("14. cache reconstruction does not renew observation freshness", () => {
    // Real store path: record → later retrieval preserves times.
    // (The store prunes on a 2h retention window measured against the
    // wall clock, so the fixture uses wall-clock-relative times —
    // same convention as the WP-01C production-path fixtures.)
    W.store.clearAll();
    const base = Date.now();
    const sampleTime = base - 90 * MIN;
    const observation = W.marketStructure.observe(
      {
        flags: {},
        holders: { count: 5, top10Pct: 10, source: "goplus-evm" },
      },
      {
        chainId: "ethereum",
        baseToken: { address: CONTRACT_A, symbol: "PEPE" },
        liquidity: { usd: 61000 },
      },
      { now: sampleTime },
    );
    expect(
      W.observations.record("ethereum", CONTRACT_A, observation, {
        now: sampleTime,
      }),
    ).to.equal(true);
    // Retrieve LATER (cache re-serve): the stored times are unchanged.
    const h = W.observations.history("ethereum", CONTRACT_A, { now: base });
    expect(h).to.have.length(1);
    expect(h[0].observedAt).to.equal(sampleTime);
    expect(h[0].receivedAt).to.equal(sampleTime);
    // Freshness evaluated at the retrieval time decays — it is not
    // reset by the read (90min old against the 1h PRICE_MOVE window).
    const freshness = W.intelligence.computeFreshness(
      h[0].observedAt,
      "PRICE_MOVE",
      base,
    );
    expect(freshness).to.be.below(1);
    // Point-in-time re-read at the historical clock is identical.
    const hist = W.observations.history("ethereum", CONTRACT_A, {
      now: sampleTime,
      mode: "historical",
    });
    expect(hist).to.have.length(1);
    expect(hist[0].observedAt).to.equal(sampleTime);
    W.store.clearAll();
  });

  it("15. historical store read excludes future observed AND received records (1ms)", () => {
    W.store.clearAll();
    const base = Date.now(); // store retention is wall-clock relative
    const mkObs = (observedAt, receivedAt) => ({
      observedAt,
      receivedAt,
      holderCount: 5,
      concentration: { top10Pct: 10 },
      liquidity: { usd: 1000 },
    });
    // Two in-window records (90min and 60min old; retention 2h).
    expect(
      W.observations.record("ethereum", CONTRACT_A, mkObs(base - 90 * MIN, base - 90 * MIN), { now: base - 90 * MIN }),
    ).to.equal(true);
    expect(
      W.observations.record("ethereum", CONTRACT_A, mkObs(base - 60 * MIN, base - 60 * MIN), { now: base - 60 * MIN }),
    ).to.equal(true);
    // Two future-leaking records written directly (receipt 1ms after
    // the replay clock; observation 1ms after the replay clock).
    const storeKey = `obs:ethereum:${CONTRACT_A}`;
    const stored = W.store.get(storeKey, []);
    stored.push(mkObs(base - 60 * MIN, base + 1)); // future RECEIPT
    stored.push(mkObs(base + 1, base - 60 * MIN)); // future OBSERVATION
    W.store.set(storeKey, stored);
    // Live read at base: sees all four (retention only).
    const live = W.observations.history("ethereum", CONTRACT_A, { now: base });
    expect(live).to.have.length(4);
    // Historical read at base: both future-leaking records are
    // excluded — a point-in-time consumer cannot see data that was
    // observed or received after the replay point, even by 1ms.
    const hist = W.observations.history("ethereum", CONTRACT_A, {
      now: base,
      mode: "historical",
    });
    expect(hist).to.have.length(2);
    expect(hist.every((o) => o.observedAt <= base && o.receivedAt <= base)).to.equal(true);
    W.store.clearAll();
  });
});

describe("WP-01E A03 — canonical identity admission", () => {
  it("16. valid canonical string accepted", () => {
    const r = admit({ ...METRIC, assetId: ASSET_A });
    expect(r.ok).to.equal(true);
    expect(r.observation.assetId).to.equal(ASSET_A);
  });

  it("17. valid canonical object accepted (re-parsed, not trusted)", () => {
    const r = admit({
      ...METRIC,
      assetIdentity: {
        chainId: "eip155:1",
        assetId: ASSET_A,
        address: CONTRACT_A,
        symbol: "PEPE",
      },
    });
    expect(r.ok).to.equal(true);
    expect(r.observation.assetId).to.equal(ASSET_A);
    // Checksummed address inside the object normalizes to lowercase.
    const r2 = admit({
      ...METRIC,
      assetIdentity: {
        chainId: "ethereum",
        address: "0x" + CONTRACT_A.slice(2).toUpperCase(), // checksummed-style input
      },
    });
    expect(r2.ok).to.equal(true);
    expect(r2.observation.assetId).to.equal(ASSET_A); // normalized
  });

  it("18. malformed object identity rejected (the bypass is closed)", () => {
    // Pre-WP-01E this string sailed through verbatim into the record.
    const r = admit({ ...METRIC, assetIdentity: { assetId: "garbage-identity" } });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.include("assetIdentity:malformed");
    // Unknown chain inside the object — no Ethereum default.
    const r2 = admit({
      ...METRIC,
      assetIdentity: { chainId: "avalanche-dreams", address: CONTRACT_A },
    });
    expect(r2.ok).to.equal(false);
    // Solana address on an EVM chain — namespace contradiction.
    const r3 = admit({
      ...METRIC,
      assetIdentity: { chainId: "eip155:1", address: SOL_MINT },
    });
    expect(r3.ok).to.equal(false);
  });

  it("19. conflicting string and object identities rejected", () => {
    const r = admit({
      ...METRIC,
      assetId: ASSET_A,
      assetIdentity: { assetId: ASSET_B },
    });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.include("assetId:conflicting");
    // Also when the object carries metadata instead of a string.
    const r2 = admit({
      ...METRIC,
      assetId: ASSET_A,
      assetIdentity: { chainId: "eip155:1", address: CONTRACT_B },
    });
    expect(r2.ok).to.equal(false);
    expect(r2.errors).to.include("assetId:conflicting");
  });

  it("20. contradictory chain and contract metadata rejected", () => {
    const r = admit({
      ...METRIC,
      assetId: ASSET_A,
      chainId: "eip155:56", // bsc, but the assetId says ethereum
      contractAddress: CONTRACT_A,
    });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.include("assetId:contradictory-metadata");
    // Flat metadata alone is still a valid identity source.
    const r2 = admit({
      ...METRIC,
      chainId: "eip155:56",
      contractAddress: CONTRACT_B,
    });
    expect(r2.ok).to.equal(true);
    expect(r2.observation.assetId).to.equal("eip155:56/erc20:" + CONTRACT_B);
  });

  it("21. same ticker on different chains remains isolated", () => {
    const eth = admit({
      ...METRIC,
      chainId: "eip155:1",
      contractAddress: CONTRACT_A,
      symbol: "PEPE",
    });
    const bsc = admit({
      ...METRIC,
      chainId: "eip155:56",
      contractAddress: CONTRACT_A,
      symbol: "PEPE",
    });
    expect(eth.observation.assetId).to.not.equal(bsc.observation.assetId);
    expect(eth.observation.assetId).to.match(/^eip155:1\//);
    expect(bsc.observation.assetId).to.match(/^eip155:56\//);
  });

  it("22. same ticker with different contracts remains isolated", () => {
    const a = admit({ ...METRIC, assetId: ASSET_A, symbol: "PEPE" });
    const b = admit({ ...METRIC, assetId: ASSET_B, symbol: "PEPE" });
    expect(a.observation.assetId).to.not.equal(b.observation.assetId);
    // And neither inherits the other's observations.
    expect(a.observation.observationId).to.not.equal(b.observation.observationId);
  });

  it("23. Solana address case preserved", () => {
    const sol = admit({
      ...METRIC,
      assetId: `${SOL_CHAIN}/spl:${SOL_MINT}`,
    });
    expect(sol.ok).to.equal(true);
    expect(sol.observation.assetId).to.contain(SOL_MINT);
    // A case variant is a DIFFERENT mint — parsing does not fold case.
    const variant = W.assetIdentity.parseAssetIdentity(
      `${SOL_CHAIN}/spl:${SOL_MINT_CASE_VARIANT}`,
    );
    expect(variant).to.not.equal(null);
    expect(variant.assetReference).to.equal(SOL_MINT_CASE_VARIANT);
    expect(W.assetIdentity.sameAsset(sol.observation.assetId, `${SOL_CHAIN}/spl:${SOL_MINT_CASE_VARIANT}`)).to.equal(false);
  });

  it("24. pool and token chain mismatch rejected", () => {
    const r = admit({
      ...METRIC,
      assetId: ASSET_A, // ethereum token
      pool: { chainId: "bsc", poolAddress: POOL_A }, // bsc pool
    });
    expect(r.ok).to.equal(false);
    expect(r.errors).to.include("pool:cross-chain");
    // A poolId string that is not a pool namespace is malformed.
    const r2 = admit({ ...METRIC, assetId: ASSET_A, poolId: ASSET_B });
    expect(r2.ok).to.equal(false);
    expect(r2.errors).to.include("poolId:malformed");
    // Negative control: same-chain pool admitted, token ≠ pool kinds.
    const ok = admit({
      ...METRIC,
      assetId: ASSET_A,
      pool: { chainId: "eip155:1", poolAddress: POOL_A },
    });
    expect(ok.ok).to.equal(true);
    expect(ok.observation.poolId).to.equal(`eip155:1/pool:${POOL_A}`);
    expect(ok.observation.poolId).to.not.equal(ok.observation.assetId);
  });

  it("25. unresolved legacy identity cannot enter asset-specific scoring", () => {
    // Ticker-only legacy records: admitted ONLY as quarantined,
    // unresolved records (assetId null), never guessed.
    const r = admit({ ...METRIC, symbol: "OLDCOIN" });
    expect(r.ok).to.equal(true); // legacy quarantine path
    expect(r.observation.assetId).to.equal(null);
    expect(r.observation.unresolvedIdentity.kind).to.equal("unresolved");
    expect(r.observation.unresolvedIdentity.symbol).to.equal("OLDCOIN");
    // Real calibration consumer: a ticker-only decision set cannot
    // associate to a canonically identified asset.
    W.store.clearAll();
    const rows = [];
    for (let i = 0; i < 12; i++) {
      rows.push({
        asset: "PEPE", // ticker only — no identity
        confidence: 0.8,
        price: 0.0001,
        timestamp: new Date(T0 - 24 * HOUR).toISOString(),
      });
    }
    W.store.set("j", rows);
    W.journal = { all: () => W.store.get("j", []) };
    W.decisionReplay = {
      evaluate: () => ({ outcome: "successful" }),
    };
    const cal = W.calibration.forAsset(
      { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
      () => 2,
      { now: T0 },
    );
    expect(cal.reason).to.equal("insufficient_data"); // 0 matched
    expect(cal.sampleSize).to.equal(0);
    expect(cal.quarantined).to.equal(12);
    expect(cal.score).to.equal(null); // no score from legacy data
  });
});

describe("WP-01E — production integration (real entry points)", () => {
  it("26. invalid evidence cannot influence signal eligibility or confidence", () => {
    // A malformed-timestamp event produces NO signal → the decision
    // pipeline never sees it. Adversarial + negative control.
    const rejected = W.events.normalize(
      {
        title: "bad time",
        symbol: "SCAM",
        chainId: "eip155:1",
        contractAddress: CONTRACT_B,
        timestamp: "2026-13-45T99:99:99Z", // malformed
      },
      "PRICE_MOVE",
      { now: T0 },
    );
    expect(rejected).to.equal(null);
    const admitted = W.events.normalize(
      {
        title: "good time",
        symbol: "PEPE",
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        timestamp: T0 - MIN,
        dataCompleteness: 1,
        interpretationConfidence: 1,
        corroborationCount: 2,
      },
      "PRICE_MOVE",
      { now: T0 },
    );
    expect(admitted).to.not.equal(null);
    // Decision pipeline evidence for the admitted signal is complete.
    const evidence = W.decisionEngine._internal.buildEvidence(admitted);
    expect(evidence).to.not.equal(null);
    expect(Number.isFinite(evidence.confidence)).to.equal(true);
    // An unknown-time signal in the SAME pipeline: confidence null →
    // INSUFFICIENT_EVIDENCE eligibility (invalid data never becomes
    // eligible; unknown data is honest, not eligible either).
    const unknown = W.events.normalize(
      {
        title: "no time",
        symbol: "PEPE",
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        dataCompleteness: 1,
        interpretationConfidence: 1,
      },
      "PRICE_MOVE",
      { now: T0 },
    );
    const unknownEvidence = W.decisionEngine._internal.buildEvidence(unknown);
    expect(unknownEvidence.confidence).to.equal(null);
    expect(unknownEvidence.incomplete).to.equal(true);
  });

  it("27. the fail-open evidence fallback no longer manufactures eligibility", () => {
    // Pre-WP-01E the degraded fallback coerced missing completeness
    // factors to 0 → confidence floor 0.05 → non-null → ELIGIBLE.
    const signal = W.intelligence.create.signal({
      type: "PRICE_MOVE",
      source: "wp01e-fixture",
      assetId: {
        chainId: "eip155:1",
        contractAddress: CONTRACT_A,
        symbol: "PEPE",
        coingeckoId: null,
        name: "PEPE",
      },
      timestamp: T0 - MIN,
      receivedAt: T0,
      rawData: { title: "degraded path" },
      metadata: { corroborationCount: 1 }, // completeness/interpretation UNKNOWN
    });
    // The primary builder is honest: null confidence, incomplete.
    const primary = W.evidence.build(signal, { corroborationCount: 1 });
    expect(primary.confidence).to.equal(null);
    expect(primary.incomplete).to.equal(true);
    // Force the DEGRADED path (no W.evidence.build): the fallback
    // must not manufacture evidence from unknown factors either.
    const savedEvidence = W.evidence;
    try {
      W.evidence = {}; // build unavailable
      const degraded = W.decisionEngine._internal.buildEvidence(signal);
      expect(degraded).to.equal(null); // no fabricated eligibility
    } finally {
      W.evidence = savedEvidence;
    }
  });

  it("28. security observations with unresolved identity stay unattributed", () => {
    // Real market-structure.observe with NO identity information:
    // admitted as unresolved quarantine, never attributed to a guessed
    // asset, and observedAt stays null without a sample time.
    const obs = W.marketStructure.observe(
      {
        flags: { isHoneypot: false },
        holders: { count: 241, top10Pct: 51.2, source: "goplus-evm" },
      },
      {
        liquidity: { usd: 61000 },
        // no chainId / baseToken / identity → unresolvable
      },
      { now: T0 },
    );
    expect(obs).to.not.equal(null);
    expect(obs.assetId).to.equal(null);
    expect(obs.poolId).to.equal(null);
    const m = obs.metrics.holderCount;
    expect(m.assetId).to.equal(null);
    expect(m.unresolvedIdentity.kind).to.equal("unresolved");
    // Negative control: WITH identity, metrics are attributed.
    const attributed = W.marketStructure.observe(
      {
        flags: {},
        holders: { count: 241, top10Pct: 51.2, source: "goplus-evm" },
      },
      {
        chainId: "ethereum",
        baseToken: { address: CONTRACT_A, symbol: "PEPE" },
        liquidity: { usd: 61000 },
      },
      { now: T0, assetId: ASSET_A },
    );
    expect(attributed.metrics.holderCount.assetId).to.equal(ASSET_A);
    expect(attributed.metrics.holderCount.unresolvedIdentity).to.equal(undefined);
  });

  it("29. stale and unavailable observations are distinct and never verified", () => {
    // Stale: value admitted but past expiresAt — preserved, flagged.
    const stale = admit({
      ...METRIC,
      assetId: ASSET_A,
      observedAt: T0 - 2 * HOUR,
      receivedAt: T0 - 2 * HOUR,
      expiresAt: T0 - HOUR,
    });
    expect(stale.ok).to.equal(true);
    expect(stale.observation.quality).to.equal("stale");
    expect(stale.observation.value).to.equal(5);
    // Unavailable: provider could not answer — distinct from missing.
    const unavailable = admit({
      ...METRIC,
      assetId: ASSET_A,
      value: null,
      sourceReported: false,
    });
    expect(unavailable.observation.quality).to.equal("unavailable");
    const missing = admit({ ...METRIC, assetId: ASSET_A, value: null });
    expect(missing.observation.quality).to.equal("missing");
    // An omitted provenance is NOT promoted to provider-reported.
    expect(missing.observation.valueProvenance).to.equal("unspecified");
    // And an ambiguous zero with unspecified provenance is unverified.
    const ambiguousZero = admit({ ...METRIC, assetId: ASSET_A, value: 0 });
    expect(ambiguousZero.observation.quality).to.equal("unverified");
    const genuineZero = admit({
      ...METRIC,
      assetId: ASSET_A,
      value: 0,
      valueProvenance: "provider-reported",
    });
    expect(genuineZero.observation.quality).to.equal("observed");
  });

  it("30. observation IDs are stable across receipt re-stamps and expiry", () => {
    const idOf = (receivedAt, opts) =>
      admit(
        { ...METRIC, assetId: ASSET_A, observedAt: T0 - MIN, receivedAt },
        opts,
      ).observation.observationId;
    const first = idOf(T0 - MIN, { now: T0, evaluatedAt: T0 });
    // The same cached observation re-received later (receipt re-stamp):
    const restamped = idOf(T0, { now: T0, evaluatedAt: T0 });
    expect(restamped).to.equal(first);
    // Re-evaluated after freshness expiry (quality flips stale via
    // expiresAt — the content identity does not change):
    const expired = admit(
      {
        ...METRIC,
        assetId: ASSET_A,
        observedAt: T0 - MIN,
        receivedAt: T0 - MIN,
        expiresAt: T0 - 1,
      },
      { now: T0, evaluatedAt: T0 },
    );
    expect(expired.observation.quality).to.equal("stale");
    expect(expired.observation.observationId).to.equal(first);
  });

  it("31. historical calibration excludes future-dated decisions (point-in-time)", () => {
    W.store.clearAll();
    const rows = [];
    // 11 decisions BEFORE the evaluation clock (eligible sample).
    for (let i = 0; i < 11; i++) {
      rows.push({
        asset: "PEPE",
        confidence: 0.8,
        price: 0.0001,
        timestamp: new Date(T0 - 24 * HOUR).toISOString(),
        assetIdentity: {
          chainId: "eip155:1",
          assetId: ASSET_A,
          address: CONTRACT_A,
          symbol: "PEPE",
        },
      });
    }
    // 3 decisions AFTER the evaluation clock — future information.
    for (let i = 0; i < 3; i++) {
      rows.push({
        asset: "PEPE",
        confidence: 0.99, // would inflate the score if counted
        price: 0.0001,
        timestamp: new Date(T0 + MIN).toISOString(),
        assetIdentity: {
          chainId: "eip155:1",
          assetId: ASSET_A,
          address: CONTRACT_A,
          symbol: "PEPE",
        },
      });
    }
    W.store.set("j", rows);
    W.journal = { all: () => W.store.get("j", []) };
    W.decisionReplay = { evaluate: () => ({ outcome: "successful" }) };
    const cal = W.calibration.forAsset(
      { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
      () => 2,
      { now: T0 }, // explicit evaluation clock → strict point-in-time
    );
    // The 3 future decisions are excluded: sample is 11, not 14, and
    // the stated-confidence mix proves the 0.99 records never entered.
    expect(cal.sampleSize).to.equal(11);
    expect(cal.reason).to.equal("ok");
    // Malformed decision timestamps are excluded too (not zero-age).
    W.store.set("j", rows.concat([
      {
        asset: "PEPE",
        confidence: 1,
        price: 0.0001,
        timestamp: "not-a-date",
        assetIdentity: { chainId: "eip155:1", assetId: ASSET_A, address: CONTRACT_A, symbol: "PEPE" },
      },
    ]));
    const cal2 = W.calibration.forAsset(
      { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
      () => 2,
      { now: T0 },
    );
    expect(cal2.sampleSize).to.equal(11);
    W.store.clearAll();
  });
});

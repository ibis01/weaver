// WP-01E regression fixtures — temporal integrity (scenarios 18-23).
// Contract: observedAt stays null when unknown (receipt time is
// never substituted); cache reads never renew timestamps; future
// data is not admitted; historical evaluation consumes only
// information available at the injected evaluation clock.
// Baseline defect class (reproduced on fdb85c82): types.js computeFreshness
// returned 1.0 for future timestamps; scoring stamped Date.now() as
// observedAt (meme-opportunity.js prov()).
const { expect } = require("chai");

const T = W.temporalIntegrity;

const T0 = 1_700_000_000_000; // fixed evaluation clock
const HOUR = 3600 * 1000;
const SKEW = T.CLOCK_SKEW_TOLERANCE_MS; // 5 min, documented

describe("WP-01C temporal integrity", () => {
  it("S18: missing creation/observation timestamp stays null", () => {
    const built = T.createTemporalEnvelope({ receivedAt: T0 }, { now: T0, evaluatedAt: T0 });
    expect(built.ok).to.equal(true);
    expect(built.envelope.observedAt).to.equal(null); // never fabricated
    expect(built.envelope.receivedAt).to.equal(T0);
    // Unknown observation time ⇒ unknown freshness (not 0, not 1):
    expect(T.computeFreshnessAt(null, HOUR, T0)).to.equal(null);
  });

  it("S19: stale snapshot reconstruction keeps the value and marks it stale", () => {
    const admitted = W.evidenceAdmission.admitObservation(
      {
        metric: "price.usd",
        value: 0.5,
        valueKind: "price",
        source: "dexscreener",
        observedAt: T0 - 2 * HOUR,
        receivedAt: T0 - 2 * HOUR,
        expiresAt: T0 - HOUR, // expired an hour before evaluation
        methodologyVersion: "test-v1",
        assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      },
      { now: T0, evaluatedAt: T0 },
    );
    expect(admitted.ok).to.equal(true);
    expect(admitted.observation.quality).to.equal("stale");
    expect(admitted.observation.value).to.equal(0.5); // preserved, flagged
    expect(admitted.observation.observedAt).to.equal(T0 - 2 * HOUR);
  });

  it("S20: a cache read does not renew timestamps", () => {
    const first = T.createTemporalEnvelope(
      { observedAt: T0 - 3 * HOUR, receivedAt: T0 - 3 * HOUR, expiresAt: T0 + HOUR },
      { now: T0, evaluatedAt: T0 },
    ).envelope;
    // Cache re-serve one hour later:
    const restamped = T.stampReceipt(first, T0 + HOUR, { now: T0 + HOUR });
    expect(restamped.ok).to.equal(true);
    expect(restamped.envelope.observedAt).to.equal(T0 - 3 * HOUR); // UNCHANGED
    expect(restamped.envelope.receivedAt).to.equal(T0 + HOUR); // receipt updated
    expect(restamped.envelope.receiptCount).to.equal(1);
    expect(restamped.envelope.expiresAt).to.equal(T0 + HOUR); // UNCHANGED
    // Freshness evaluated at the re-serve time decays; it is not reset:
    expect(T.computeFreshnessAt(first.observedAt, 2 * HOUR, T0 + HOUR)).to.equal(0);
    expect(T.computeFreshnessAt(first.observedAt, 6 * HOUR, T0 + HOUR)).to.be.above(0);
  });

  it("S21: future-dated observations are rejected beyond clock-skew tolerance", () => {
    const farFuture = T0 + 6 * HOUR;
    expect(T.validateObservationTime(farFuture, { now: T0 }).ok).to.equal(false);
    expect(T.validateObservationTime(farFuture, { now: T0 }).reason).to.equal("future");
    expect(T.validateObservationTime(T0 + 2 * 60 * 1000, { now: T0 }).ok).to.equal(true); // within skew
    const built = T.createTemporalEnvelope({ observedAt: farFuture, receivedAt: T0 }, { now: T0, evaluatedAt: T0 });
    expect(built.ok).to.equal(false);
    expect(built.errors).to.deep.equal(["observedAt:future"]);
    // Freshness: impossible observations earn no credit (baseline gave 1.0):
    expect(T.computeFreshnessAt(farFuture, HOUR, T0)).to.equal(0);
    expect(T.computeFreshnessAt(T0 + 60 * 1000, HOUR, T0)).to.equal(1); // skew treated as current
    // types.js computeFreshness gains the same rule:
    expect(W.intelligence.computeFreshness(farFuture, "PRICE_MOVE", T0)).to.equal(0);
    expect(W.intelligence.computeFreshness(T0 - 60 * 1000, "PRICE_MOVE", T0)).to.be.above(0);
  });

  it("S22: historical evaluation at an injected timestamp cannot consume future information", () => {
    const observed = T0 - 10 * HOUR;
    // Evidence that only arrived AFTER the historical evaluation point:
    const lateEvidence = T0 - 2 * HOUR;
    // Evaluating the world at T0-8h (replay):
    const replayAt = T0 - 8 * HOUR;
    expect(T.computeFreshnessAt(observed, 2 * HOUR, replayAt)).to.equal(0); // already 8h old at replay
    expect(T.computeFreshnessAt(lateEvidence, 2 * HOUR, replayAt)).to.equal(0); // "future" at replay ⇒ 0, not 1
    // The same evaluation with an explicit injected clock equals a
    // wall-clock evaluation performed AT that historical instant:
    expect(W.intelligence.computeFreshness(observed, "PRICE_MOVE", replayAt)).to.equal(
      T.computeFreshnessAt(observed, (W.intelligence.freshnessWindows["PRICE_MOVE"] || 3600) * 1000, replayAt),
    );
  });

  it("S23: missing original observation time is never replaced by receivedAt", () => {
    const admitted = W.evidenceAdmission.admitObservation(
      {
        metric: "liquidity.usd",
        value: 120000,
        valueKind: "nonNegative",
        source: "dexscreener",
        // no observedAt — provider did not report one
        receivedAt: T0,
        methodologyVersion: "test-v1",
        assetId: `eip155:1/erc20:0x${"b".repeat(40)}`,
      },
      { now: T0, evaluatedAt: T0 },
    );
    expect(admitted.ok).to.equal(true);
    expect(admitted.observation.observedAt).to.equal(null);
    expect(admitted.observation.receivedAt).to.equal(T0);
    expect(admitted.observation.observedAt === admitted.observation.receivedAt).to.equal(false);
  });

  it("envelope validation rejects malformed instants and never throws", () => {
    expect(T.createTemporalEnvelope({ observedAt: "not-a-number" }, { now: T0, evaluatedAt: T0 }).ok).to.equal(false);
    expect(T.createTemporalEnvelope({ observedAt: -1 }, { now: T0, evaluatedAt: T0 }).ok).to.equal(false);
    expect(T.stampReceipt(null, T0).ok).to.equal(false);
  });
});

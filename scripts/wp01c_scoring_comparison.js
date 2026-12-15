// WP-01C scoring-impact comparison (§5 of the milestone brief).
//
// Runs ONE fixed set of deterministic fixtures against ONE repo root
// (baseline or repaired) and prints a JSON document on stdout.
//
// Usage: node wp01c_scoring_comparison.js <repo-root>
//
// The fixtures exercise the production scoring surfaces that WP-01C
// touched, with everything else held identical (no scoring weights or
// thresholds are changed by this script or by the milestone).

"use strict";

const root = process.argv[2];
if (!root) {
  console.error("usage: node wp01c_scoring_comparison.js <repo-root>");
  process.exit(2);
}

const { JSDOM } = require("jsdom");
const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost/" });
global.window = dom.window;
global.document = dom.window.document;
try {
  global.navigator = dom.window.navigator;
} catch (_) {
  // Node ≥21 defines a read-only global navigator — jsdom's is not
  // required for the modules under comparison.
}
global.localStorage = dom.window.localStorage;
global.location = global.window.location;

const path = require("path");
const W = {};
global.W = W;
global.window.W = W;

// Minimal in-memory store (journal/fixtures only).
W.store = {
  _data: {},
  get(k, f) { return this._data[k] !== undefined ? this._data[k] : f; },
  set(k, v) { this._data[k] = v; },
  delete(k) { delete this._data[k]; },
  clearAll() { this._data = {}; },
};

// Canonical modules — same load order as test/setup.js.
require(path.join(root, "js/models/asset.js"));
require(path.join(root, "js/intelligence/types.js"));
require(path.join(root, "js/intelligence/numeric.js"));
require(path.join(root, "js/intelligence/asset-identity.js"));
require(path.join(root, "js/intelligence/temporal.js"));
require(path.join(root, "js/intelligence/evidence-admission.js"));
require(path.join(root, "js/intelligence/evidence-builder.js"));
require(path.join(root, "js/intelligence/decision-engine.js"));
require(path.join(root, "js/intelligence/calibration.js"));
require(path.join(root, "js/intelligence/events.js"));

const T0 = 1_700_000_000_000; // fixed evaluation clock
const out = { root, fixtures: {} };

// ── Fixture 1: candidate admission — future-dated raw event ─────
// The events collector normalizes a raw event dated 2h in the future.
{
  const raw = {
    type: "PRICE_MOVE",
    title: "future-dated event",
    source: "fixture",
    timestamp: new Date(T0 + 2 * 3600 * 1000).toISOString(),
    chainId: "eip155:1",
    contractAddress: "0x" + "a".repeat(40),
    symbol: "PEPE",
    impactValue: 0.9,
  };
  let admitted = null;
  let detail = null;
  try {
    const s = W.events.normalize(raw, "PRICE_MOVE");
    admitted = s !== null && s !== undefined;
    if (s) detail = { timestamp: s.timestamp, receivedAt: s.receivedAt ?? null };
  } catch (e) {
    admitted = false;
    detail = { error: e.message };
  }
  out.fixtures.futureDatedEvent = { admitted, detail };
}

// ── Fixture 2: candidate admission — event with no provider time ─
{
  const raw = {
    type: "PRICE_MOVE",
    title: "no provider time",
    source: "fixture",
    chainId: "eip155:1",
    contractAddress: "0x" + "a".repeat(40),
    symbol: "PEPE",
    impactValue: 0.9,
  };
  let admitted = null;
  let detail = null;
  try {
    const s = W.events.normalize(raw, "PRICE_MOVE");
    admitted = s !== null && s !== undefined;
    if (s) detail = { timestamp: s.timestamp, receivedAt: s.receivedAt ?? null };
  } catch (e) {
    admitted = false;
    detail = { error: e.message };
  }
  out.fixtures.eventWithoutProviderTime = { admitted, detail };
}

// ── Fixture 3: evidence confidence for a signal with unknown time ─
{
  const signal = W.intelligence.create.signal({
    type: "PRICE_MOVE",
    source: "fixture",
    assetId: {
      chainId: "eip155:1",
      contractAddress: "0x" + "a".repeat(40),
      symbol: "PEPE",
      coingeckoId: null,
      name: "PEPE",
    },
    // no timestamp on the repaired path; the baseline backfills now
    receivedAt: T0,
    rawData: { title: "unknown-time signal", impactValue: 0.9 },
    metadata: { corroborationCount: 2, dataCompleteness: 1, interpretationConfidence: 1 },
  });
  const ev = W.evidence.build(signal, {
    corroborationCount: 2,
    dataCompleteness: 1,
    interpretationConfidence: 1,
    evaluatedAt: T0,
  });
  out.fixtures.confidenceUnknownTime = {
    timestamp: signal.timestamp,
    freshness: ev.freshness,
    confidence: ev.confidence,
    incomplete: ev.incomplete,
  };
}

// ── Fixture 4: evidence confidence for a fresh, complete signal ──
// Guard: the honest paths must be unaffected.
{
  const signal = W.intelligence.create.signal({
    type: "PRICE_MOVE",
    source: "fixture",
    assetId: {
      chainId: "eip155:1",
      contractAddress: "0x" + "a".repeat(40),
      symbol: "PEPE",
      coingeckoId: null,
      name: "PEPE",
    },
    timestamp: T0 - 60 * 1000,
    receivedAt: T0,
    rawData: { title: "fresh complete signal", impactValue: 0.9 },
    metadata: { corroborationCount: 2, dataCompleteness: 1, interpretationConfidence: 1 },
  });
  const ev = W.evidence.build(signal, {
    corroborationCount: 2,
    dataCompleteness: 1,
    interpretationConfidence: 1,
    evaluatedAt: T0,
  });
  out.fixtures.confidenceFreshComplete = {
    freshness: ev.freshness,
    confidence: ev.confidence,
    incomplete: ev.incomplete,
  };
}

// ── Fixture 5: calibration association + eligibility ─────────────
// 12 decisions on contract A and 12 on contract B, identical ticker.
{
  const CONTRACT_A = "0x" + "a".repeat(40);
  const CONTRACT_B = "0x" + "b".repeat(40);
  const mk = (contract) => ({
    asset: "PEPE",
    confidence: 0.8,
    price: 0.0001,
    timestamp: new Date(T0).toISOString(),
    assetIdentity: {
      chainId: "eip155:1",
      assetId: `eip155:1/erc20:${contract}`,
      address: contract,
      symbol: "PEPE",
    },
    _outcome: 1,
  });
  // Baseline decisions carry no identity fields — the baseline matched
  // by ticker alone. Repaired decisions carry canonical identity.
  // To compare association semantics on IDENTICAL inputs, the records
  // carry the identity on both trees (the baseline module ignores it
  // and matches by ticker; the repaired module matches by identity).
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(mk(CONTRACT_A));
  for (let i = 0; i < 12; i++) rows.push(mk(CONTRACT_B));
  W.store.clearAll();
  W.store.set("j", rows);
  W.journal = { all: () => W.store.get("j", []) };
  W.decisionReplay = {
    evaluate: (d) => ({ outcome: d._outcome === 1 ? "successful" : "unsuccessful" }),
  };
  const lookup = () => 2;
  const rA = W.calibration.forAsset(
    { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
    lookup,
    { now: T0 },
  );
  out.fixtures.calibrationAssociation = {
    sampleSizeForContractA: rA.sampleSize ?? null,
    quarantined: rA.quarantined ?? null,
    reason: rA.reason,
    score: rA.score,
    minimumRequired: 10,
    eligible: rA.score != null,
  };
}

// ── Fixture 6: calibration eligibility of legacy ticker-only records ──
{
  const rows = [];
  for (let i = 0; i < 12; i++) {
    rows.push({
      asset: "PEPE", // ticker only — unresolvable identity
      confidence: 0.8,
      price: 0.0001,
      timestamp: new Date(T0).toISOString(),
      _outcome: 1,
    });
  }
  W.store.clearAll();
  W.store.set("j", rows);
  W.journal = { all: () => W.store.get("j", []) };
  const CONTRACT_A = "0x" + "a".repeat(40);
  const r = W.calibration.forAsset(
    { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
    () => 2,
    { now: T0 },
  );
  out.fixtures.calibrationLegacyRecords = {
    sampleSize: r.sampleSize ?? null,
    quarantined: r.quarantined ?? null,
    reason: r.reason,
    eligible: r.score != null,
  };
}

// ── Fixture 7: ambiguous upstream zero admission quality ─────────
{
  const liquidity = 0; // Worker payload: Number(x) || 0
  // Repaired ingestion marks the provenance; the baseline has no
  // provenance concept. Admission quality is compared as admitted.
  let quality = null;
  let provenance = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation({
      assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      metric: "market_structure.liquidity.usd",
      value: liquidity,
      valueKind: "nonNegative",
      unit: "usd",
      source: "worker-discovery",
      methodologyVersion: "market-structure-v1",
      observedAt: T0,
      receivedAt: T0,
      valueProvenance: "worker-normalized",
    });
    quality = admitted.ok ? admitted.observation.quality : "admission_failed";
    provenance = admitted.ok ? admitted.observation.valueProvenance : null;
  } catch (e) {
    quality = "error:" + e.message;
  }
  out.fixtures.ambiguousZeroAdmission = { quality, provenance };
}

// ── Fixture 8: decision-engine eligibility for an unknown-time signal ──
{
  const signal = W.intelligence.create.signal({
    type: "PRICE_MOVE",
    source: "fixture",
    assetId: {
      chainId: "eip155:1",
      contractAddress: "0x" + "a".repeat(40),
      symbol: "PEPE",
      coingeckoId: null,
      name: "PEPE",
    },
    receivedAt: T0,
    rawData: { title: "unknown-time", impactValue: 0.9 },
    metadata: { corroborationCount: 2, dataCompleteness: 1, interpretationConfidence: 1 },
  });
  const evidence = W.decisionEngine._internal.buildEvidence(signal);
  out.fixtures.decisionEngineEvidence = {
    confidence: evidence ? evidence.confidence : null,
    incomplete: evidence ? evidence.incomplete : null,
    dataFreshness: evidence ? evidence.dataFreshness : null,
  };
}

// ══ WP-01E fixtures (2026-12-16) ══════════════════════════════════
// The fixtures below exercise the three WP-01E acceptance findings on
// the SAME deterministic inputs across both trees. The baseline tree
// predates the WP-01E APIs (mode parameters, rejection trace,
// resolveAdmissionIdentity), so every fixture is feature-guarded and
// records the absence explicitly instead of crashing.

// ── Fixture 9: A01 — malformed event timestamp ───────────────────
// A provider-reported timestamp that cannot be parsed. Baseline:
// laundered into the unknown-time state (admitted, timestamp null).
// Repaired: rejected; the rejection is traceable.
{
  const raw = {
    type: "PRICE_MOVE",
    title: "malformed time",
    source: "fixture",
    timestamp: "not-a-date",
    chainId: "eip155:1",
    contractAddress: "0x" + "a".repeat(40),
    symbol: "PEPE",
    impactValue: 0.9,
  };
  let admitted = null;
  let detail = null;
  try {
    const s = W.events.normalize(raw, "PRICE_MOVE", { now: T0 });
    admitted = s !== null && s !== undefined;
    if (s) detail = { timestamp: s.timestamp };
  } catch (e) {
    admitted = false;
    detail = { error: e.message };
  }
  let trace = null;
  try {
    trace = W.events.rejectionCounters();
  } catch (_) {
    trace = "unavailable"; // baseline has no rejection trace
  }
  out.fixtures.malformedTimestampEvent = { admitted, detail, trace };
}

// ── Fixture 10: A01 — excessively future-dated event ─────────────
{
  const raw = {
    type: "PRICE_MOVE",
    title: "future event",
    source: "fixture",
    timestamp: new Date(T0 + 2 * 3600 * 1000).toISOString(),
    chainId: "eip155:1",
    contractAddress: "0x" + "a".repeat(40),
    symbol: "PEPE",
    impactValue: 0.9,
  };
  let admitted = null;
  let timestampState = null;
  try {
    const s = W.events.normalize(raw, "PRICE_MOVE", { now: T0 });
    admitted = s !== null && s !== undefined;
    timestampState = s ? (s.timestamp === null ? "unknown" : "preserved") : "rejected";
  } catch (e) {
    admitted = false;
    timestampState = "error:" + e.message;
  }
  out.fixtures.futureEventClassification = { admitted, timestampState };
}

// ── Fixture 11: A02 — historical admission, 1ms-future observation ──
// Baseline has no evaluation modes: it validates against the wall
// clock with live tolerance and ADMITS the future observation.
// Repaired historical mode rejects it outright.
{
  const input = {
    assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
    metric: "market_structure.liquidity.usd",
    value: 61000,
    valueKind: "nonNegative",
    unit: "usd",
    source: "wp01e-comparison",
    methodologyVersion: "market-structure-v1",
    observedAt: T0 + 1, // one millisecond past the evaluation clock
    receivedAt: T0 - 1000,
  };
  let result = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation(input, {
      now: T0,
      evaluatedAt: T0,
      mode: "historical", // ignored by the baseline tree
    });
    result = admitted.ok
      ? { ok: true, observedAt: admitted.observation.observedAt }
      : { ok: false, errors: admitted.errors };
  } catch (e) {
    result = { ok: false, errors: ["error:" + e.message] };
  }
  out.fixtures.historicalFutureObservation = result;
}

// ── Fixture 12: A02 — historical receipt uncertainty preserved ────
// Replay of an observation whose receipt time was never recorded.
// Baseline fabricates receivedAt = Math.min(now, evaluatedAt) — a
// receipt that never existed. Repaired: receivedAt stays null and the
// record states pointInTimeVerified:false.
{
  const input = {
    assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
    metric: "market_structure.liquidity.usd",
    value: 61000,
    valueKind: "nonNegative",
    unit: "usd",
    source: "wp01e-comparison",
    methodologyVersion: "market-structure-v1",
    observedAt: T0 - 60 * 1000,
    // no receivedAt — never recorded
  };
  let result = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation(input, {
      evaluatedAt: T0,
      mode: "historical", // ignored by the baseline tree
    });
    result = admitted.ok
      ? {
          receivedAt: admitted.observation.receivedAt,
          receiptKnown: admitted.observation.receiptKnown ?? null,
          pointInTimeVerified: admitted.observation.pointInTimeVerified ?? null,
        }
      : { ok: false, errors: admitted.errors };
  } catch (e) {
    result = { ok: false, errors: ["error:" + e.message] };
  }
  out.fixtures.historicalReceiptUncertainty = result;
}

// ── Fixture 13: A03 — identity-object bypass ─────────────────────
// A garbage canonical identifier inside an assetIdentity OBJECT.
// Baseline: the object path bypassed canonical parsing — admitted
// verbatim with assetId "garbage-identity". Repaired: rejected.
{
  let result = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation({
      assetIdentity: { assetId: "garbage-identity" },
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0,
      receivedAt: T0,
    }, { now: T0, evaluatedAt: T0 });
    result = admitted.ok
      ? { ok: true, assetId: admitted.observation.assetId }
      : { ok: false, errors: admitted.errors };
  } catch (e) {
    result = { ok: false, errors: ["error:" + e.message] };
  }
  out.fixtures.identityObjectBypass = result;
}

// ── Fixture 14: A03 — conflicting string vs object identity ───────
// assetId string (contract A) AND an object identity (contract B).
// Baseline: the object silently WINS (the string is dropped) —
// admitted as contract B. Repaired: rejected as conflicting.
{
  const A = `eip155:1/erc20:0x${"a".repeat(40)}`;
  const B = `eip155:1/erc20:0x${"b".repeat(40)}`;
  let result = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation({
      assetId: A,
      assetIdentity: { assetId: B },
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0,
      receivedAt: T0,
    }, { now: T0, evaluatedAt: T0 });
    result = admitted.ok
      ? { ok: true, assetId: admitted.observation.assetId }
      : { ok: false, errors: admitted.errors };
  } catch (e) {
    result = { ok: false, errors: ["error:" + e.message] };
  }
  out.fixtures.conflictingStringObjectIdentity = result;
}

// ── Fixture 15: A03 — cross-chain token/pool admission ────────────
// Ethereum token + BSC pool. Baseline: admitted (pool chain never
// checked against the token chain). Repaired: rejected.
{
  let result = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation({
      assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      pool: { chainId: "bsc", poolAddress: `0x${"e".repeat(40)}` },
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0,
      receivedAt: T0,
    }, { now: T0, evaluatedAt: T0 });
    result = admitted.ok
      ? { ok: true, poolId: admitted.observation.poolId }
      : { ok: false, errors: admitted.errors };
  } catch (e) {
    result = { ok: false, errors: ["error:" + e.message] };
  }
  out.fixtures.crossChainPoolAdmission = result;
}

// ── Fixture 16: boundary check — omitted provenance promotion ─────
// Baseline: an omitted valueProvenance is promoted to
// "provider-reported" (a claim nobody made). Repaired: "unspecified",
// and an ambiguous zero with unspecified provenance is unverified.
{
  let unspecified = null;
  let zeroQuality = null;
  try {
    const admitted = W.evidenceAdmission.admitObservation({
      assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0,
      receivedAt: T0,
      // no valueProvenance
    }, { now: T0, evaluatedAt: T0 });
    unspecified = admitted.observation.valueProvenance;
    const zero = W.evidenceAdmission.admitObservation({
      assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      metric: "m",
      value: 0,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0,
      receivedAt: T0,
      // no valueProvenance
    }, { now: T0, evaluatedAt: T0 });
    zeroQuality = zero.observation.quality;
  } catch (e) {
    unspecified = "error:" + e.message;
  }
  out.fixtures.omittedProvenance = { valueProvenance: unspecified, zeroQuality };
}

// ── Fixture 17: boundary check — observation ID stability ─────────
// The SAME observation re-received with a later receipt time.
// Baseline: receivedAt is part of the id digest → different id →
// dedup/replay see two facts. Repaired: content identity only →
// same id.
{
  const mk = (receivedAt) => {
    const admitted = W.evidenceAdmission.admitObservation({
      assetId: `eip155:1/erc20:0x${"a".repeat(40)}`,
      metric: "m",
      value: 5,
      valueKind: "nonNegative",
      source: "wp01e-comparison",
      methodologyVersion: "v1",
      observedAt: T0 - 1000,
      receivedAt,
    }, { now: T0, evaluatedAt: T0 });
    return admitted.observation.observationId;
  };
  let idsEqual = null;
  try {
    idsEqual = mk(T0 - 1000) === mk(T0);
  } catch (e) {
    idsEqual = "error:" + e.message;
  }
  out.fixtures.observationIdStability = { idsEqual };
}

// ── Fixture 18: A02 — calibration point-in-time sample membership ─
// 11 decisions BEFORE the evaluation clock and 3 dated AFTER it.
// Baseline: future-dated decisions enter the sample (sampleSize 14).
// Repaired: calibration is point-in-time — future decisions are
// excluded (sampleSize 11).
{
  const CONTRACT_A = "0x" + "a".repeat(40);
  const mk = (ts, conf) => ({
    asset: "PEPE",
    confidence: conf,
    price: 0.0001,
    timestamp: new Date(ts).toISOString(),
    assetIdentity: {
      chainId: "eip155:1",
      assetId: `eip155:1/erc20:${CONTRACT_A}`,
      address: CONTRACT_A,
      symbol: "PEPE",
    },
  });
  const rows = [];
  for (let i = 0; i < 11; i++) rows.push(mk(T0 - 24 * 3600 * 1000, 0.8));
  for (let i = 0; i < 3; i++) rows.push(mk(T0 + 60 * 1000, 0.99));
  W.store.clearAll();
  W.store.set("j", rows);
  W.journal = { all: () => W.store.get("j", []) };
  W.decisionReplay = {
    evaluate: () => ({ outcome: "successful" }),
  };
  let r = null;
  try {
    r = W.calibration.forAsset(
      { chainId: "eip155:1", address: CONTRACT_A, symbol: "PEPE" },
      () => 2,
      { now: T0 },
    );
  } catch (e) {
    r = { reason: "error:" + e.message };
  }
  out.fixtures.calibrationPointInTime = {
    sampleSize: r.sampleSize ?? null,
    score: r.score ?? null,
    reason: r.reason ?? null,
  };
}

process.stdout.write("===JSON===\n" + JSON.stringify(out, null, 1));

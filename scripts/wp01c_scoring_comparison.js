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

process.stdout.write("===JSON===\n" + JSON.stringify(out, null, 1));

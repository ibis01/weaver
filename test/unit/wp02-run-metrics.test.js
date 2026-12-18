'use strict';

// WP-02 Phase D — run-metrics regression tests.
//
// Contract under test (js/intelligence/run-metrics.js):
//   - measured values are recorded as numbers;
//   - a value that could not be measured is reported as UNKNOWN —
//     never substituted with 0;
//   - a run receipt is frozen once taken; later mutations throw;
//   - identical runs produce identical receipts (deterministic order).

const { expect } = require("chai");
const runMetrics = require("../../js/intelligence/run-metrics.js");

describe("WP-02 Phase D — run metrics (measured vs unknown)", () => {
  it("records measured counters and gauges as numbers", () => {
    const run = runMetrics.createRun("unit-run");
    run.count("provider-fetch:attempts");
    run.count("provider-fetch:attempts");
    run.count("provider-fetch:rate-limited");
    run.gauge("provider-fetch:last-backoff-ms", 500);
    const snap = run.snapshot();
    expect(snap.measured.counters["provider-fetch:attempts"]).to.equal(2);
    expect(snap.measured.counters["provider-fetch:rate-limited"]).to.equal(1);
    expect(snap.measured.gauges["provider-fetch:last-backoff-ms"]).to.equal(500);
    expect(snap.durationMs).to.be.a("number").that.is.at.least(0);
  });

  it("a non-finite gauge value is UNKNOWN — never stored as 0", () => {
    const run = runMetrics.createRun("unknown-gauge");
    run.gauge("latency-p95", NaN);
    run.gauge("latency-p99", undefined);
    const snap = run.snapshot();
    expect(snap.measured.gauges).to.not.have.property("latency-p95");
    expect(snap.measured.gauges).to.not.have.property("latency-p99");
    expect(snap.unknown).to.deep.equal(["latency-p95", "latency-p99"]);
    // Zero is never fabricated for an unknown metric.
    expect(JSON.stringify(snap)).to.not.contain('"latency-p95":0');
  });

  it("markUnknown records a probed-but-unmeasured key and removes it from measured", () => {
    const run = runMetrics.createRun("mark-unknown");
    run.count("events", 3);
    run.markUnknown("events"); // later found unmeasurable
    const snap = run.snapshot();
    expect(snap.measured.counters).to.not.have.property("events");
    expect(snap.unknown).to.deep.equal(["events"]);
  });

  it("a measured counter supersedes a prior unknown probe of the same key", () => {
    const run = runMetrics.createRun("supersede");
    run.markUnknown("retries");
    run.count("retries", 2);
    const snap = run.snapshot();
    expect(snap.measured.counters.retries).to.equal(2);
    expect(snap.unknown).to.deep.equal([]);
  });

  it("the receipt is frozen and later mutations throw (no post-receipt drift)", () => {
    const run = runMetrics.createRun("frozen");
    run.count("attempts", 1);
    const snap = run.snapshot();
    expect(Object.isFrozen(snap)).to.equal(true);
    expect(Object.isFrozen(snap.measured)).to.equal(true);
    expect(() => run.count("attempts", 1)).to.throw(/closed/);
    expect(() => run.gauge("x", 1)).to.throw(/closed/);
    expect(() => run.markUnknown("x")).to.throw(/closed/);
    // The receipt still reflects only the pre-receipt measurements.
    expect(run.snapshot().measured.counters.attempts).to.equal(1);
  });

  it("identical runs produce identical receipts (deterministic order)", () => {
    function makeRun(name) {
      const r = runMetrics.createRun(name);
      r.count("b-key", 2);
      r.count("a-key", 1);
      r.gauge("g1", 0.5);
      r.markUnknown("zz-unknown");
      r.markUnknown("aa-unknown");
      return r.snapshot();
    }
    const s1 = makeRun("det");
    const s2 = makeRun("det");
    const strip = (s) =>
      JSON.stringify({
        measured: s.measured,
        unknown: s.unknown,
        name: s.name,
      });
    expect(strip(s1)).to.equal(strip(s2));
    expect(s1.unknown).to.deep.equal(["aa-unknown", "zz-unknown"]);
  });

  it("rejects invalid inputs loudly (no silent metric corruption)", () => {
    const run = runMetrics.createRun("strict");
    expect(() => runMetrics.createRun("")).to.throw(TypeError);
    expect(() => run.count("k", 0.5)).to.throw(TypeError);
    expect(() => run.count("", 1)).to.throw(TypeError);
    expect(() => run.gauge("", 1)).to.throw(TypeError);
  });

  it("exposes the weaver-run-metrics-v1 contract version", () => {
    expect(runMetrics.VERSION).to.equal("weaver-run-metrics-v1");
    const run = runMetrics.createRun("version");
    expect(run.snapshot().contract).to.equal("weaver-run-metrics-v1");
  });
});

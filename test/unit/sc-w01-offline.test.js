"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

describe("SC-W01 offline scalability smoke", function () {
  this.timeout(20000);
  it("keeps fixture-only baseline invariants and exposes diagnostic gaps separately", function () {
    const env = { ...process.env };
    delete env.BASE_URL; delete env.PERFORMANCE_BASE_URL; delete env.WEAVER_E2E_LIVE;
    const output = execFileSync(process.execPath, [path.resolve("performance/sc-w01-offline.mjs"), "--smoke"],
      { env, encoding: "utf8", timeout: 15000 });
    const line = output.trim().split("\n").find(x => x.startsWith('{"schema":"sc-w01-offline/v1"'));
    assert.ok(line);
    const report = JSON.parse(line);
    assert.deepEqual(report.network, { externalCalls: 0, unmatchedFixtures: 0 });
    assert.equal(report.cacheRuns[0].upstreamCalls, 1);
    assert.equal(report.expected429.sequential, 429);
    assert.ok(report.providerQueue.peak <= 4);
    assert.equal(report.providerQueue.retryCalls, 2);
    assert.equal(report.publicSnapshot[0].statuses[200], 20);
    assert.equal(report.observations.length, 9);
    assert.ok(report.observations.every(o => ["PASS", "KNOWN-GAP"].includes(o.status)));
  });
});

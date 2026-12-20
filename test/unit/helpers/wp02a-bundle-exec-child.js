'use strict';

// WP-02A Phase F helper: executes the ACTUAL shipped production bundle
// (dist/bundle.js) inside an isolated jsdom browser realm and reports
// what the executed artifact exposed. Runs as a child process so the
// bundle's timers cannot hold the mocha run open; the result travels
// back on stdout as a single RESULT:{...} JSON line.

let result = { ok: false, error: "unreached" };
try {
  const fs = require("fs");
  const path = require("path");
  const { JSDOM } = require("jsdom");

  const bundlePath =
    process.env.WEAVER_BUNDLE_PATH ||
    path.join(__dirname, "..", "..", "dist", "bundle.js");
  const bundle = fs.readFileSync(bundlePath, "utf8");

  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
    url: "http://localhost/",
    pretendToBeVisual: true,
    runScripts: "outside-only",
  });
  const w = dom.window;
  w.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({
      pairs: [{ chainId: "ethereum", baseToken: { address: "0xabc" } }],
    }),
  });

  // Execute the shipped artifact in the browser realm.
  w.eval(bundle);

  const providerFetchVersion =
    w.W && w.W.providerFetch && w.W.providerFetch.VERSION;
  const runMetricsVersion = w.W && w.W.runMetrics && w.W.runMetrics.VERSION;

  // The MEASURED-input identity contract, executed from the bundle.
  // The shipped bundle loads the FROZEN meme-opportunity engine, so it
  // is detached for this heuristic-path assertion and restored
  // afterwards (the frozen methodology keeps its own suites).
  const savedOpportunity = w.W.memeOpportunity;
  w.W.memeOpportunity = undefined;
  const scoreResult = w.W.gems.score({
    chainId: "ethereum",
    liquidity: { usd: 500000 },
    volume: { h24: 250000 },
    pairCreatedAt: Date.now() - 48 * 3600 * 1000,
    priceChange: { h1: 3, h6: 5, h24: 30 },
  });
  w.W.memeOpportunity = savedOpportunity;

  const fetchOutcomeP = w.W.providerFetch
    .fetchJson("https://provider.test/endpoint", {
      fetchFn: w.fetch,
      delayFn: () => Promise.resolve(),
    })
    .then((r) => r.kind)
    .catch((e) => "error:" + e.message);

  const runMetricsP = (async () => {
    const run = w.W.runMetrics.createRun("bundle-exec");
    run.count("measured", 1);
    const snap = run.snapshot();
    return snap.measured.counters.measured === 1 && snap.unknown.length === 0;
  })();

  Promise.all([fetchOutcomeP, runMetricsP])
    .then(([fetchOutcome, metricsOk]) => {
      result = {
        ok:
          providerFetchVersion === "weaver-provider-fetch-v1" &&
          runMetricsVersion === "weaver-run-metrics-v1" &&
          scoreResult.scoreVersion === "gem-v2" &&
          scoreResult.score === 80 &&
          fetchOutcome === "ok" &&
          metricsOk === true,
        providerFetchVersion,
        runMetricsVersion,
        scoreVersion: scoreResult.scoreVersion,
        measuredScore: scoreResult.score,
        fetchOutcome,
        metricsOk,
      };
      console.log("RESULT:" + JSON.stringify(result));
      process.exit(0);
    })
    .catch((e) => {
      result = { ok: false, error: "async:" + e.message };
      console.log("RESULT:" + JSON.stringify(result));
      process.exit(0);
    });
} catch (e) {
  result = { ok: false, error: e.message };
  console.log("RESULT:" + JSON.stringify(result));
  process.exit(0);
}

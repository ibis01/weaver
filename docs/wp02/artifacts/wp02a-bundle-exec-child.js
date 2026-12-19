'use strict';

// WP-02A Phase F — the shipped dist/bundle.js is verified by executing it
// in an ISOLATED child process (a browser-realm simulation). The child:
//   1. Loads the ACTUAL dist/bundle.js (not a copy, not a re-build).
//   2. Confirms that provider-fetch, run-metrics and the gem-v2 scorer
//      are live in the bundle (the concat.js registration works).
//   3. Scores the measured fixture and confirms the gem-v2 heuristic
//      produces the SAME result as gem-v1 for MEASURED inputs (80).
//   4. Classifies a mocked provider response through the real
//      fetchJson boundary and confirms the outcome kind.
// The parent test reads the child's stdout RESULT line and asserts
// every field. The child exits 0 on success.

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const bundlePath = process.env.WEAVER_BUNDLE_PATH ||
  path.join(__dirname, "..", "..", "dist", "bundle.js");

if (!fs.existsSync(bundlePath)) {
  console.error("BUNDLE_NOT_FOUND: " + bundlePath);
  process.exit(1);
}

const bundleSource = fs.readFileSync(bundlePath, "utf8");

// Browser-realm simulation: a minimal DOM/global stub.
const window = {
  W: {},
  document: {
    createElement: () => ({ style: {}, setAttribute: () => {}, appendChild: () => {} }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    body: { appendChild: () => {} },
    head: { appendChild: () => {} },
  },
  location: { href: "http://localhost/", protocol: "http:", hostname: "localhost", pathname: "/", search: "", hash: "" },
  navigator: { userAgent: "test" },
  localStorage: {
    _data: {},
    getItem(k) { return this._data[k] || null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; },
  },
  fetch: async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => [],
  }),
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  Date,
  JSON,
  Math,
  Number,
  String,
  Array,
  Object,
  Promise,
  Error,
  TypeError,
  isNaN,
  parseInt,
  parseFloat,
  encodeURIComponent,
  decodeURIComponent,
  RegExp,
  Map,
  Set,
  Symbol,
  Proxy,
  Reflect,
  requestAnimationFrame: (fn) => setTimeout(fn, 16),
  cancelAnimationFrame: clearTimeout,
  performance: { now: () => Date.now() },
  CustomEvent: class CustomEvent { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
  MutationObserver: class MutationObserver { observe() {} disconnect() {} },
  IntersectionObserver: class IntersectionObserver { observe() {} disconnect() {} unobserve() {} },
};

try {
  // Execute the ACTUAL dist bundle in the simulated realm.
  const vmContext = vm.createContext(window);
  vm.runInContext(bundleSource, vmContext, { filename: "dist/bundle.js", timeout: 15000 });

  const W = window.W;

  // Verify the modules are live.
  const providerFetchVersion = W.providerFetch && W.providerFetch.version;
  const runMetricsVersion = W.runMetrics && W.runMetrics.version;
  const scoreVersion = W.gems && W.gems.scoreVersion;

  // Score the measured fixture.
  const measuredPair = {
    chainId: "ethereum",
    liquidity: { usd: 500000 },
    volume: { h24: 250000 },
    pairCreatedAt: Date.now() - 48 * 3600 * 1000,
    priceChange: { h1: 3, h6: 5, h24: 30 },
  };
  const measuredScore = W.gems && typeof W.gems.score === "function"
    ? W.gems.score(measuredPair).score
    : null;

  // Classify a mocked provider response through fetchJson.
  let fetchOutcome = null;
  if (W.providerFetch && typeof W.providerFetch.fetchJson === "function") {
    try {
      // Override fetch for the classification test.
      const originalFetch = window.fetch;
      window.fetch = async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => [
          { chainId: "ethereum", baseToken: { address: "0xabc" } },
        ],
      });
      const result = await W.providerFetch.fetchJson(
        "https://api.dexscreener.com/latest/dex/tokens/0xabc",
        { schema: "dexPairList" },
      );
      fetchOutcome = result.ok ? "ok" : "not-ok";
      window.fetch = originalFetch;
    } catch (e) {
      fetchOutcome = "error: " + (e.message || "unknown").slice(0, 100);
    }
  }

  const result = {
    ok: true,
    providerFetchVersion: providerFetchVersion || "missing",
    runMetricsVersion: runMetricsVersion || "missing",
    scoreVersion: scoreVersion || "missing",
    measuredScore: measuredScore,
    fetchOutcome: fetchOutcome || "not-tested",
  };
  console.log("RESULT:" + JSON.stringify(result));
  process.exit(0);
} catch (e) {
  console.log("RESULT:" + JSON.stringify({
    ok: false,
    error: (e.message || "unknown").slice(0, 300),
  }));
  process.exit(1);
}

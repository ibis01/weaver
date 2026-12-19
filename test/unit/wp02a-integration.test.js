'use strict';

// WP-02A Phase F — adversarial regression tests through REAL production
// entry points (the actual gems scanner, the actual provider-fetch
// boundary, the actual ingestion mapper and the actual shipped bundle).
//
// Contracts under test:
//   1. Every discovery-provider request classifies into exactly one of
//      ok / confirmed-empty / invalid / unavailable — a rate-limit
//      response disguised as empty data can NEVER masquerade as a
//      confirmed-empty answer, and a successful HTTP status never
//      substitutes for valid provider content.
//   2. Missing information cannot fabricate scores: unknown age,
//      unknown liquidity and unknown momentum produce explicit
//      dataGaps — never a fabricated penalty, bonus or neutral point.
//      A worker-normalized zero (the frozen Worker's Number(x) || 0)
//      is a gap, while a provider-reported zero keeps its real
//      meaning. A future timestamp is invalid, not a measured age.
//   3. Ranking is deterministic and chain-aware: deduplication keys on
//      chain + address so identical symbols on different chains are
//      distinct assets, and the presentation order is independent of
//      input permutation.
//   4. Runtime metrics reflect actual scan behavior: every scan
//      freezes its own receipt; measured values are numbers, absent
//      keys were not measured, and a completed scan with zero
//      candidates is distinguished from a failed scan that
//      established no reliable coverage.
//   5. The production browser bundle contains AND executes the new
//      functionality (evaluated in an isolated child process).

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

// The real runtime schema registry is REQUIRED by these contracts
// (schema enforcement at the production call sites). Loading it here
// makes the contracts independent of the load order / ambient mock
// state of other suites in the same mocha process — the module is an
// idempotent IIFE that re-attaches the real implementation.
require("../../js/api/schemas.js");

describe("WP-02A Phase F — provider reliability at the production call site", () => {
  const FD = () => global.W.gems._internal.fetchDexScreener;
  const URL_OK = "https://api.dexscreener.com/latest/dex/tokens/0xabc";

  afterEach(() => {
    global.W.providerFetch._resetTotalsForTests();
  });

  function jsonResponse(status, body, headers) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        get: (name) =>
          headers && headers[name.toLowerCase()] !== undefined
            ? headers[name.toLowerCase()]
            : null,
      },
      json: async () => body,
    };
  }

  it("a healthy pair-array response resolves with the parsed value", async () => {
    global.fetch = async () =>
      jsonResponse(200, [
        { chainId: "ethereum", baseToken: { address: "0xabc" } },
      ]);
    const v = await FD()(URL_OK, { schema: "dexPairList" });
    expect(v).to.be.an("array").with.lengthOf(1);
  });

  it("a {pairs:[...]} response resolves with the parsed value", async () => {
    global.fetch = async () =>
      jsonResponse(200, {
        pairs: [{ chainId: "ethereum", baseToken: { address: "0xabc" } }],
      });
    const v = await FD()("https://api.dexscreener.com/latest/dex/search?q=x");
    expect(v).to.have.property("pairs");
  });

  it("a legitimate empty array is CONFIRMED-EMPTY data (ok), never an error", async () => {
    global.fetch = async () => jsonResponse(200, []);
    const v = await FD()(URL_OK, { schema: "dexPairList" });
    expect(v).to.deep.equal([]);
  });

  it("a rate-limit response disguised as empty data is UNAVAILABLE — never a confirmed-empty answer", async () => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return jsonResponse(429, []);
    };
    let caught = null;
    try {
      await FD()(URL_OK, { schema: "dexPairList", backoffBaseMs: 1, delayFn: () => Promise.resolve() });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.not.equal(null);
    expect(String(caught.message)).to.match(/^unavailable:/);
    // Bounded retry: 2 attempts, then fail closed.
    expect(calls).to.equal(2);
  });

  it("a malformed HTTP 200 body is INVALID, never ok", async () => {
    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => {
        throw new Error("unexpected token");
      },
    });
    let caught = null;
    try {
      await FD()(URL_OK, { schema: "dexPairList" });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^invalid:json:/);
  });

  it("a pair without baseToken.address fails the provider schema (INVALID)", async () => {
    global.fetch = async () =>
      jsonResponse(200, [{ chainId: "ethereum", baseToken: {} }]);
    let caught = null;
    try {
      await FD()(URL_OK, { schema: "dexPairList" });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^invalid:schema:/);
  });

  it("a pair without chainId fails the provider schema (INVALID)", async () => {
    global.fetch = async () =>
      jsonResponse(200, [{ baseToken: { address: "0xabc" } }]);
    let caught = null;
    try {
      await FD()(URL_OK, { schema: "dexPairList" });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^invalid:schema:/);
  });

  it("a transient 5xx recovers on the deterministic retry", async () => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      if (calls === 1) return jsonResponse(502, { error: "bad gateway" });
      return jsonResponse(200, []);
    };
    const v = await FD()(URL_OK, {
      backoffBaseMs: 1,
      delayFn: () => Promise.resolve(),
    });
    expect(v).to.deep.equal([]);
    expect(calls).to.equal(2);
  });

  it("a permanent 4xx is INVALID and is NOT retried", async () => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return jsonResponse(403, { error: "forbidden" });
    };
    let caught = null;
    try {
      await FD()(URL_OK, { schema: "dexPairList" });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^invalid:HTTP 403/);
    expect(calls).to.equal(1);
  });

  it("HTTP 429 with Retry-After honors the header (capped)", async () => {
    global.fetch = async () =>
      jsonResponse(429, { error: "rate limited" }, { "retry-after": "1" });
    const delays = [];
    let caught = null;
    try {
      await FD()(URL_OK, {
        schema: "dexPairList",
        backoffBaseMs: 1,
        retryAfterCapMs: 30000,
        delayFn: (ms) => {
          delays.push(ms);
          return Promise.resolve();
        },
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.not.equal(null);
    expect(delays).to.deep.equal([1000]); // Retry-After: 1 → 1000ms
  });

  it("HTTP 429 without Retry-After uses the deterministic backoff", async () => {
    global.fetch = async () => jsonResponse(429, { error: "rate limited" });
    const delays = [];
    let caught = null;
    try {
      await FD()(URL_OK, {
        backoffBaseMs: 250,
        delayFn: (ms) => {
          delays.push(ms);
          return Promise.resolve();
        },
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.not.equal(null);
    expect(delays).to.deep.equal([250]);
  });

  it("retry exhaustion classifies UNAVAILABLE after the bounded budget", async () => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return jsonResponse(500, { error: "server error" });
    };
    let caught = null;
    try {
      await FD()(URL_OK, {
        schema: "dexPairList",
        attempts: 3,
        backoffBaseMs: 1,
        delayFn: () => Promise.resolve(),
      });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^unavailable:HTTP 500/);
    expect(calls).to.equal(3);
  });

  it("a timeout is measured as a timeout (separate from other transport failures)", async function () {
    this.timeout(4000);
    global.fetch = (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const e = new Error("The operation was aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    const { createRun } = global.W.runMetrics;
    const run = createRun("provider-timeout-test");
    let caught = null;
    try {
      await FD()(URL_OK, {
        schema: "dexPairList",
        timeoutMs: 60,
        backoffBaseMs: 1,
        delayFn: () => Promise.resolve(),
        run,
      });
    } catch (e) {
      caught = e;
    }
    expect(String(caught && caught.message)).to.match(/^unavailable:timeout:/);
    const receipt = run.snapshot();
    expect(receipt.measured.counters["provider-fetch:timeouts"]).to.equal(2);
    expect(receipt.measured.counters["provider-fetch:attempts"]).to.equal(2);
    expect(receipt.measured.counters["provider-fetch:outcome:unavailable"]).to.equal(1);
  });

  it("run metrics record attempts and outcomes on the injected run", async () => {
    global.fetch = async () =>
      jsonResponse(200, [
        { chainId: "ethereum", baseToken: { address: "0xabc" } },
      ]);
    const { createRun } = global.W.runMetrics;
    const run = createRun("provider-ok-test");
    await FD()(URL_OK, { schema: "dexPairList", run });
    const receipt = run.snapshot();
    expect(receipt.measured.counters["provider-fetch:attempts"]).to.equal(1);
    expect(receipt.measured.counters["provider-fetch:outcome:ok"]).to.equal(1);
    expect(receipt.unknown).to.deep.equal([]);
  });
});

describe("WP-02A Phase F — evidence integrity in the real scorer", () => {
  const score = () => global.W.gems.score;

  // Hermetic heuristic path: other suites in this mocha process load the
  // FROZEN meme-opportunity engine, which would analyze the pair first.
  // These contracts exercise the gem-v2 HEURISTIC path, so the frozen
  // engine is detached for the duration of each case and restored
  // afterwards (methodology untouched — it keeps its own suites).
  let savedOpportunity;
  beforeEach(() => {
    savedOpportunity = global.W.memeOpportunity;
    global.W.memeOpportunity = undefined;
  });
  afterEach(() => {
    global.W.memeOpportunity = savedOpportunity;
  });

  it("a FUTURE pairCreatedAt is invalid, not a measured brand-new age", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() + 3600 * 1000, // 1h in the future
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = score()(pair);
    expect(r.ageH).to.equal(null);
    expect(r.dataGaps).to.include("age");
    expect(r.reasons.join(" | ")).to.not.include("Brand new");
    // 25 (healthy liquidity) + 0 (vol-ratio 0.5) + 20 momentum + 15 buyers
    expect(r.score).to.equal(60);
  });

  it("a worker-normalized zero liquidity is a GAP — it cannot fabricate the micro-liquidity rug penalty", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 0, provenance: "worker-normalized" },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = score()(pair);
    expect(r.liq).to.equal(null);
    expect(r.dataGaps).to.include("liquidity");
    expect(r.dataGaps).to.include("liquidity:worker-normalized-zero");
    expect(r.reasons.join(" | ")).to.not.include("Micro liquidity");
    // 0 (liq skipped) + 0 (vol-ratio skipped: liquidity unmeasured) +
    // 20 momentum + 20 age + 15 buyers = 55 (gem-v1 fabricated -20 → 35).
    expect(r.score).to.equal(55);
  });

  it("a provider-reported zero liquidity keeps its MEASURED rug evidence", () => {
    const pair = {
      chainId: "ethereum",
      liquidity: { usd: 0 },
      volume: { h24: 0 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5, h24: 30 },
    };
    const r = score()(pair);
    expect(r.liq).to.equal(0);
    expect(r.dataGaps).to.not.include("liquidity");
    expect(r.reasons.join(" | ")).to.include("Micro liquidity — rug risk");
  });

  it("an entry with a MISSING score never outranks an entry with a MEASURED zero score", () => {
    const keyA = "0x" + "a".repeat(40);
    const keyB = "0x" + "b".repeat(40);
    const measuredZero = {
      pair: { chainId: "ethereum", baseToken: { address: keyA } },
      analysis: { score: 0 },
      observedAt: 500,
    };
    const missingScore = {
      pair: { chainId: "ethereum", baseToken: { address: keyB } },
      analysis: undefined,
      observedAt: 9000,
    };
    const merged = global.W.gems._internal.mergeRecentGems([
      missingScore,
      measuredZero,
    ]);
    expect(merged[0].pair.baseToken.address).to.equal(keyA);
    expect(merged[1].pair.baseToken.address).to.equal(keyB);
  });

  it("an incomplete candidate carries explicit dataGaps on its analysis", () => {
    const r = score()({ chainId: "ethereum", baseToken: { address: "0xabc" } });
    expect(Array.isArray(r.dataGaps)).to.equal(true);
    expect(r.dataGaps).to.include("liquidity");
    expect(r.dataGaps).to.include("volume-ratio:liquidity-unmeasured");
    expect(r.dataGaps).to.include("momentum-h24");
    expect(r.dataGaps).to.include("age");
  });
});

describe("WP-02A Phase F — scanner integration with the reliability layer", () => {
  const ADDR = "0x" + "1".repeat(40);
  const ADDR2 = "0x" + "2".repeat(40);

  let originalFetch;
  let originalUi;
  let originalWorkerBase;
  let originalApi;

  function mockPair(chainId, address, overrides = {}) {
    return Object.assign(
      {
        chainId,
        baseToken: { address, symbol: "TST", name: "Test token" },
        liquidity: { usd: 200000 },
        volume: { h24: 500000 },
        priceChange: { h1: 5, h6: 5, h24: 15 },
        pairCreatedAt: Date.now() - 48 * 3600 * 1000,
        priceUsd: "0.01",
        url: "https://dexscreener.com/test",
        pairAddress: "0xpair",
      },
      overrides,
    );
  }

  function buildScanDom() {
    const root = document.createElement("div");
    root.innerHTML = `
      <select id="g-min"><option value="0" selected>0</option></select>
      <select id="g-chain"><option value="">All</option></select>
      <input type="checkbox" id="g-hide-risk">
      <input type="checkbox" id="g-only-pass">
      <div id="g-stats"></div>
      <div id="g-body"></div>
    `;
    document.body.appendChild(root);
    return root;
  }

  // Full-surface fetch mock: every provider family the scanner touches.
  // opts: { snapshot, boosts, profiles, tokens, search, onCall }
  function installScanFetch(opts = {}) {
    const calls = [];
    global.fetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (opts.onCall) opts.onCall(u);
      const reply = (status, body) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => body,
      });
      if (u.includes("/discovery/snapshot")) {
        if (opts.snapshot === undefined) throw new Error("unexpected: " + u);
        if (typeof opts.snapshot === "number") return reply(opts.snapshot, {});
        return reply(200, opts.snapshot);
      }
      if (u.includes("token-boosts")) {
        if (opts.boosts === undefined) return reply(200, []);
        if (typeof opts.boosts === "number") return reply(opts.boosts, {});
        return reply(200, opts.boosts);
      }
      if (u.includes("token-profiles")) {
        if (opts.profiles === undefined) return reply(200, []);
        if (typeof opts.profiles === "number") return reply(opts.profiles, {});
        return reply(200, opts.profiles);
      }
      if (u.includes("/latest/dex/tokens/")) {
        if (opts.tokens === undefined) return reply(200, { pairs: [] });
        if (typeof opts.tokens === "number") return reply(opts.tokens, {});
        return reply(200, opts.tokens);
      }
      if (u.includes("/latest/dex/search")) {
        if (opts.search === undefined) return reply(200, { pairs: [] });
        if (typeof opts.search === "number") return reply(opts.search, {});
        return reply(200, opts.search);
      }
      if (u.includes("/meme/alert")) return reply(200, { ok: true });
      // Security-provider fallback (GoPlus / honeypot.is / shield):
      // a minimal body the adapters read as "no data".
      return reply(200, {});
    };
    return calls;
  }

  beforeEach(function () {
    this.timeout(6000);
    originalFetch = global.fetch;
    originalUi = global.W.ui;
    originalWorkerBase = global.W.workerBase;
    originalApi = global.W.api;
    // W.api is frozen — replace the whole object, keeping its members.
    global.W.api = Object.assign({}, global.W.api, {
      trending: async () => ({ coins: [] }),
    });
    global.W.ui = {
      spinner: () => "<spinner>",
      empty: (icon, title, note) =>
        '<div class="empty">' + String(title) + "|" + String(note) + "</div>",
      toast: () => {},
      modal: () => {},
    };
    global.W.workerBase = "https://worker.test";
    global.localStorage.clear();
    global.W.gems._internal.resetShieldCache();
    global.W.gems._internal.resetSeen();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    global.W.ui = originalUi;
    global.W.workerBase = originalWorkerBase;
    global.W.api = originalApi;
    global.localStorage.clear();
    global.W.gems._internal.resetShieldCache();
    global.W.gems._internal.resetSeen();
  });

  it("the scanner routes the Worker snapshot through the reliability layer (outcome recorded on the receipt)", async () => {
    installScanFetch({
      snapshot: {
        tokens: [
          {
            address: ADDR,
            chainId: "ethereum",
            symbol: "WRK",
            liquidity: 0,
            volume24h: 1000,
            priceChange: { h1: 1, h6: 2, h24: 3 },
            pairCreatedAt: Date.now() - 48 * 3600 * 1000,
            priceUsd: "0.5",
            sources: ["worker-snapshot"],
          },
        ],
        _meta: { methodologyVersion: "discovery-v3" },
      },
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(receipt).to.not.equal(null);
    expect(
      receipt.measured.counters["scan:provider:worker-snapshot:ok"],
    ).to.equal(1);
    expect(receipt.measured.counters["scan:snapshot-tokens"]).to.equal(1);
    expect(receipt.measured.counters["scan:completed"]).to.equal(1);
    // The worker path must NOT fall through to the live providers.
    expect(receipt.measured.counters["scan:provider:dex-boosts:ok"]).to.equal(
      undefined,
    );
  });

  it("a confirmed-empty Worker snapshot falls back to the live scan and is measured as confirmed-empty", async () => {
    installScanFetch({ snapshot: { tokens: [] } });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(
      receipt.measured.counters["scan:provider:worker-snapshot:confirmed-empty"],
    ).to.equal(1);
    expect(
      receipt.measured.counters["scan:provider:dex-boosts:confirmed-empty"],
    ).to.equal(1);
    expect(receipt.measured.counters["scan:completed"]).to.equal(1);
    expect(receipt.measured.counters["scan:completed-zero-candidates"]).to.equal(1);
  });

  it("a Worker snapshot whose tokens fail the identity schema is INVALID and the scan falls back", async () => {
    installScanFetch({
      snapshot: { tokens: [{ address: ADDR }] }, // chainId missing
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(
      receipt.measured.counters["scan:provider:worker-snapshot:invalid"],
    ).to.equal(1);
    // The live path served the scan.
    expect(receipt.measured.counters["scan:provider:dex-boosts:confirmed-empty"]).to.equal(1);
    expect(receipt.measured.counters["scan:completed"]).to.equal(1);
  });

  it("an unavailable Worker snapshot is measured as unavailable and the scan falls back", async () => {
    installScanFetch({ snapshot: 500 });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(
      receipt.measured.counters["scan:provider:worker-snapshot:unavailable"],
    ).to.equal(1);
    expect(receipt.measured.counters["scan:completed"]).to.equal(1);
  });

  it("a healthy scan records the full measured pipeline on the receipt", async () => {
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [{ tokenAddress: ADDR, totalBoosts: 5 }],
      tokens: { pairs: [mockPair("ethereum", ADDR)] },
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    const c = receipt.measured.counters;
    expect(c["scan:completed"]).to.equal(1);
    expect(c["scan:raw-candidates"]).to.equal(1);
    expect(c["scan:scored"]).to.equal(1);
    expect(c["scan:ranked"]).to.equal(1);
    expect(c["scan:shown"]).to.equal(1);
    expect(c["scan:provider:dex-boosts:ok"]).to.equal(1);
    expect(c["scan:provider:dex-profiles:confirmed-empty"]).to.equal(1);
    expect(c["scan:provider:dex-pairs:ok"]).to.equal(1);
    expect(c["scan:duplicates-removed"]).to.equal(undefined);
    // The gem card rendered with measured values.
    expect(view.querySelector("#g-body").innerHTML).to.include("TST");
    // The rendered coverage card is present and measured.
    expect(view.querySelector("#g-stats").innerHTML).to.include(
      "Run coverage (measured)",
    );
  });

  it("a provider schema rejection at the tokens call site is measured and fails the scan honestly", async function () {
    this.timeout(4000);
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [{ tokenAddress: ADDR, totalBoosts: 5 }],
      tokens: [{ baseToken: { address: ADDR } }], // chainId missing → schema rejection
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(receipt.measured.counters["scan:provider:dex-pairs:invalid"]).to.equal(1);
    expect(receipt.measured.counters["scan:failed"]).to.equal(1);
    expect(receipt.measured.counters["scan:completed"]).to.equal(undefined);
    expect(view.querySelector("#g-body").innerHTML).to.include("Gem scan failed");
  });

  it("a partial provider outage still completes with explicit partial coverage", async function () {
    this.timeout(4000);
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: 503, // outage
+      profiles: [{ tokenAddress: ADDR, totalBoosts: 0 }],
      tokens: { pairs: [mockPair("ethereum", ADDR)] },
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    const c = receipt.measured.counters;
    expect(c["scan:provider:dex-boosts:unavailable"]).to.equal(1);
    expect(c["scan:provider:dex-profiles:ok"]).to.equal(1);
    expect(c["scan:provider:dex-pairs:ok"]).to.equal(1);
    expect(c["scan:completed"]).to.equal(1);
    expect(c["scan:failed"]).to.equal(undefined);
    expect(view.querySelector("#g-body").innerHTML).to.include("TST");
  });

  it("a complete provider outage is a FAILED scan — never a completed zero-candidate scan", async function () {
    this.timeout(6000);
    installScanFetch({ snapshot: 500, boosts: 500, profiles: 500 });
    global.W.api = Object.assign({}, global.W.api, {
      trending: async () => {
        throw new Error("unavailable:trending-down");
      },
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    const c = receipt.measured.counters;
    expect(c["scan:failed"]).to.equal(1);
    expect(c["scan:completed"]).to.equal(undefined);
    expect(c["scan:provider:dex-boosts:unavailable"]).to.equal(1);
    expect(c["scan:provider:dex-profiles:unavailable"]).to.equal(1);
    expect(c["scan:provider:coinpaprika-trending:unavailable"]).to.equal(1);
    expect(view.querySelector("#g-body").innerHTML).to.include(
      "no reliable coverage was established",
    );
  });

  it("a completed scan with providers answering and zero candidates renders a CONFIRMED ABSENCE — not a failure", async () => {
    installScanFetch({ snapshot: { tokens: [] } });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    expect(receipt.measured.counters["scan:completed-zero-candidates"]).to.equal(1);
    expect(receipt.measured.counters["scan:failed"]).to.equal(undefined);
    expect(view.querySelector("#g-body").innerHTML).to.include(
      "confirmed absence",
    );
  });

  it("identical addresses on DIFFERENT chains are distinct assets (no cross-chain discard)", async () => {
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [{ tokenAddress: ADDR, totalBoosts: 5 }],
      tokens: [
        mockPair("ethereum", ADDR, { liquidity: { usd: 900000 } }),
        mockPair("base", ADDR, { liquidity: { usd: 100000 } }),
      ],
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    const c = receipt.measured.counters;
    expect(c["scan:scored"]).to.equal(2);
    expect(c["scan:duplicates-removed"]).to.equal(undefined);
    expect(view.querySelector("#g-body").innerHTML).to.include("ethereum");
    expect(view.querySelector("#g-body").innerHTML).to.include("base");
  });

  it("duplicate candidates on the SAME chain are deduplicated and measured", async () => {
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [{ tokenAddress: ADDR, totalBoosts: 5 }],
      tokens: [
        mockPair("ethereum", ADDR, { liquidity: { usd: 900000 } }),
        mockPair("ethereum", ADDR.toUpperCase(), { liquidity: { usd: 100000 } }),
      ],
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const receipt = global.W.gems.lastRunMetrics();
    const c = receipt.measured.counters;
    expect(c["scan:raw-candidates"]).to.equal(2);
    expect(c["scan:duplicates-removed"]).to.equal(1);
    expect(c["scan:scored"]).to.equal(1);
  });

  it("deterministic ranking survives input permutation", async function () {
    this.timeout(6000);
    // A: healthy liquidity but NO volume interest (vol-ratio below 1).
    // B: healthy liquidity AND a real vol-ratio → higher measured score.
    const pA = mockPair("ethereum", ADDR, {
      liquidity: { usd: 300000 },
      volume: { h24: 10000 },
    });
    const pB = mockPair("ethereum", ADDR2, {
      liquidity: { usd: 800000 },
      volume: { h24: 1000000 },
    });
    const runScan = async (tokens) => {
      installScanFetch({
        snapshot: { tokens: [] },
        boosts: [
          { tokenAddress: ADDR, totalBoosts: 1 },
          { tokenAddress: ADDR2, totalBoosts: 1 },
        ],
        tokens,
      });
      const view = buildScanDom();
      await global.W.gems.scan(view);
      return view.querySelector("#g-body").innerHTML;
    };
    const html1 = await runScan([pA, pB]);
    const html2 = await runScan([pB, pA]);
    const order1 = html1.indexOf(ADDR) < html1.indexOf(ADDR2) ? "A" : "B";
    const order2 = html2.indexOf(ADDR) < html2.indexOf(ADDR2) ? "A" : "B";
    expect(order1).to.equal(order2);
    // B has the higher measured liquidity-driven score and must lead.
    expect(order2).to.equal("B");
  });

  it("repeated scans do not contaminate each other's metrics", async function () {
    this.timeout(6000);
    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [{ tokenAddress: ADDR, totalBoosts: 5 }],
      tokens: { pairs: [mockPair("ethereum", ADDR)] },
    });
    const view1 = buildScanDom();
    await global.W.gems.scan(view1);
    const receipt1 = global.W.gems.lastRunMetrics();
    expect(receipt1.measured.counters["scan:scored"]).to.equal(1);

    installScanFetch({
      snapshot: { tokens: [] },
      boosts: [
        { tokenAddress: ADDR, totalBoosts: 5 },
        { tokenAddress: ADDR2, totalBoosts: 5 },
      ],
      tokens: { pairs: [mockPair("ethereum", ADDR), mockPair("ethereum", ADDR2)] },
    });
    const view2 = buildScanDom();
    await global.W.gems.scan(view2);
    const receipt2 = global.W.gems.lastRunMetrics();
    expect(receipt2.measured.counters["scan:scored"]).to.equal(2);
    // The first receipt is frozen and unchanged by the second scan.
    expect(receipt1.measured.counters["scan:scored"]).to.equal(1);
    expect(receipt1.endedAt).to.not.equal(receipt2.endedAt);
  });

  it("the rendered card distinguishes unknown values (em dash) from measured zeros and lists data gaps", async () => {
    installScanFetch({
      snapshot: {
        tokens: [
          {
            address: ADDR,
            chainId: "ethereum",
            symbol: "WRK",
            liquidity: 0, // worker zero-fill → unverified
            volume24h: null,
            priceChange: { h1: null, h6: null, h24: null },
            pairCreatedAt: null,
            priceUsd: "0.5",
            sources: ["worker-snapshot"],
          },
        ],
        _meta: { methodologyVersion: "discovery-v3" },
      },
    });
    const view = buildScanDom();
    await global.W.gems.scan(view);
    const html = view.querySelector("#g-body").innerHTML;
    expect(html).to.include("Data gaps");
    expect(html).to.include("liquidity:worker-normalized-zero");
    expect(html).to.include("— not scored");
  });

  it("deleting the provider-fetch module fails the scan loudly (no silent legacy fallback)", async function () {
    this.timeout(4000);
    global.W.api = Object.assign({}, global.W.api, {
      trending: async () => {
        throw new Error("unavailable:trending-down");
      },
    });
    const saved = global.W.providerFetch;
    try {
      global.W.providerFetch = undefined;
      installScanFetch({});
      const view = buildScanDom();
      await global.W.gems.scan(view);
      const receipt = global.W.gems.lastRunMetrics();
      expect(receipt.measured.counters["scan:failed"]).to.equal(1);
      expect(
        receipt.measured.counters["scan:provider:worker-snapshot:unavailable"],
      ).to.equal(1);
    } finally {
      global.W.providerFetch = saved;
    }
  });
});

describe("WP-02A Phase F — production browser bundle contains and executes the WP-02 functionality", function () {
  this.timeout(30000);

  const bundlePath = path.join(__dirname, "..", "..", "dist", "bundle.js");

  it("the shipped bundle executes in a browser realm with the WP-02 modules active", () => {
    expect(fs.existsSync(bundlePath)).to.equal(true);
    const bundle = fs.readFileSync(bundlePath, "utf8");
    expect(bundle).to.include("weaver-provider-fetch-v1");
    expect(bundle).to.include("weaver-run-metrics-v1");
    expect(bundle).to.include("gem-v2");

    const child = path.join(
      __dirname,
      "helpers",
      "wp02a-bundle-exec-child.js",
    );
    const out = execFileSync(process.execPath, [child], {
      encoding: "utf8",
      timeout: 25000,
      env: Object.assign({}, process.env, { WEAVER_BUNDLE_PATH: bundlePath }),
    });
    const jsonLine = out.trim().split("\n").filter((l) => l.startsWith("RESULT:"))[0];
    expect(jsonLine, "child must print a RESULT line").to.exist;
    const result = JSON.parse(jsonLine.slice("RESULT:".length));
    expect(result.ok).to.equal(true, JSON.stringify(result).slice(0, 500));
    expect(result.providerFetchVersion).to.equal("weaver-provider-fetch-v1");
    expect(result.runMetricsVersion).to.equal("weaver-run-metrics-v1");
    expect(result.scoreVersion).to.equal("gem-v2");
    expect(result.measuredScore).to.equal(80); // MEASURED-input identity with gem-v1
    expect(result.fetchOutcome).to.equal("ok");
  });
});

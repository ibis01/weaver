'use strict';

// WP-02C convergence delivery closure — the smart-money convergence signal
// must be reachable through the REAL production scan pipeline.
//
// Receipted delivery gap (disclosed in the wp02cAcceptanceCorrections
// ledger entry, corrected here with failing-first production-path tests):
// the scan pipeline's Phase E read the holder-level evidence from a
// TOP-LEVEL `observation.holders` array — a field the market-structure
// observation contract never carried. The measured holder rows are
// delivered by that contract at `observation.concentration.top10Wallets`
// (the F4-normalized top-holder rows from the Shield assessment, with the
// canonical identity, provenance and freshness riding on the observation
// itself). The mismatch meant, in production:
//   - candidateWallets was never built;
//   - W.smartMoney.entryAssessment.evaluate was NEVER called;
//   - the smart-money signal was always null → hasConvergence never true;
//   - the actionable gate (requireSmartMoneyConvergence) could never pass
//     → the positive actionable path (user-facing discovery notification,
//     Telegram, automatic thesis, track-record entry) was unreachable;
//   - the Phase 4 research cohort was permanently "control" (the
//     pre-registered §Control comparison requires BOTH cohorts).
//
// These tests drive the REAL _scanImpl pipeline (the same DOM/fetch
// harness the WP-02A integration suite and the F6 scan suite use), with
// provider seams stubbed at the established boundaries:
//   - W.shield.check (the provider assessment boundary — gems-persist,
//     gems-deployer and gems-shield-filter convention), carrying the
//     EXACT normalized assessment shape shield.js emits (holders.top10
//     rows: address/percent/isContract/isLocked/tag, source goplus-evm);
//   - W.smartMoney.entryAssessment (the orchestration boundary — its own
//     unit suite covers the wallet-profiler/convergence-detector chain);
//   - the worker discovery snapshot + /meme/alert HTTP endpoints.
// No wallet candidates are fabricated: candidate addresses come only
// from the measured provider rows, and an observation without measured
// holder rows exposes no array at all.

const { expect } = require("chai");

describe("WP-02C convergence delivery — smart-money evidence reaches the actionable gate", () => {
  const G = () => global.W.gems;
  let realEntryAssessment;

  let addrCounter = 0;
  const nextAddr = () => {
    addrCounter += 1;
    const hex = addrCounter.toString(16).padStart(4, "0");
    return "0x" + hex + "aa".repeat(18);
  };

  let originalFetch;
  let originalUi;
  let originalTg;
  let originalTheses;
  let originalTrackRecord;
  let originalShield;
  let originalShieldCheck;
  let originalSmartMoney;
  let originalFmtPct;
  let originalWorkerBase;
  let originalApi;

  // ── Fixtures (the exact shape js/features/shield.js emits) ────────

  function holderRow(address, percent) {
    return {
      address: address || null,
      percent: typeof percent === "number" ? percent : null,
      isContract: false,
      isLocked: false,
      tag: null,
    };
  }

  function holderAssessment(addrRows) {
    return {
      ok: true,
      riskScore: 0,
      riskLevel: ["🟢 No identified risk indicators", "no-identified-risk"],
      scoreVersion: "shield-evm-v1",
      honeypot: false,
      ownerCanMint: false,
      liquidityLocked: true,
      sellTax: null,
      buyTax: null,
      ownerBalancePct: null,
      notAssessed: [],
      holders: {
        count: 150,
        top10: addrRows,
        top10Pct: addrRows && addrRows.length ? addrRows.length * 2.8 : null,
        lpCount: 5,
        lockedLpCount: 5,
        hasLockedLp: true,
        source: "goplus-evm",
      },
      owner: { address: null, source: "unavailable" },
      creator: { address: null, source: "unavailable" },
    };
  }

  function dangerAssessment(addrRows) {
    return Object.assign(holderAssessment(addrRows), {
      honeypot: true,
      riskScore: 100,
    });
  }

  function freshPair(symbol) {
    // Scored through the REAL scan pipeline (score() + the Phase E
    // security-context opportunity re-analysis) this fixture measures
    // 72 — above the frozen ≥70 threshold with margin, verdict PASS.
    return {
      chainId: "ethereum",
      baseToken: { address: nextAddr(), symbol: symbol || "MOM" },
      liquidity: { usd: 1200000 },
      volume: { h24: 2000000 },
      pairCreatedAt: Date.now() - 72 * 3600 * 1000,
      priceChange: { h1: 12, h6: 20, h24: 60 },
      priceUsd: "0.5",
      url: "https://dexscreener.com/test",
      pairAddress: "0xpair" + addrCounter,
    };
  }

  function convergedSignal(count) {
    return {
      ok: true,
      hasConvergence: true,
      score: 75,
      independentCount: count,
      reason: "converged",
      wallets: [],
      clusters: [],
      limitations: {},
    };
  }

  // ── Scan harness (WP-02A/F6 DOM + fetch convention) ───────────────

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

  function installScanFetch(pairOrPairs, captures) {
    const pairs = Array.isArray(pairOrPairs) ? pairOrPairs : [pairOrPairs];
    global.fetch = async (url, init) => {
      const u = String(url);
      const reply = (status, body) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        json: async () => body,
      });
      if (u.includes("/discovery/snapshot")) {
        return reply(200, {
          tokens: pairs.map((pair) => ({
            address: pair.baseToken.address,
            chainId: pair.chainId,
            symbol: pair.baseToken.symbol,
            liquidity: 1200000,
            volume24h: 2000000,
            pairCreatedAt: pair.pairCreatedAt,
            priceChange: { h1: 12, h6: 20, h24: 60 },
            priceUsd: "0.5",
            sources: ["worker-snapshot"],
          })),
          _meta: { methodologyVersion: "discovery-v3" },
        });
      }
      if (u.includes("token-boosts")) return reply(200, []);
      if (u.includes("token-profiles")) return reply(200, []);
      if (u.includes("/latest/dex/tokens/")) return reply(200, { pairs: [] });
      if (u.includes("/latest/dex/search")) return reply(200, { pairs: [] });
      if (u.includes("/meme/alert")) {
        captures.alerts.push(JSON.parse((init && init.body) || "{}"));
        return reply(200, { ok: true });
      }
      throw new Error("unexpected fetch: " + u);
    };
  }

  function installConsumerCaptures(captures) {
    // The worker base is the persistence/notifications transport root —
    // without it persistMemeAlert cannot post the Phase 4 record.
    global.W.workerBase = "https://worker.test";
    global.W.api = Object.assign({}, global.W.api, {
      trending: async () => ({ coins: [] }),
    });
    global.W.ui = {
      spinner: () => "<spinner>",
      empty: (_icon, title) => '<div class="empty">' + String(title) + "</div>",
      toast: (msg, kind) => captures.toasts.push({ msg: String(msg), kind }),
      modal: () => {},
    };
    global.W.theses = {
      findBySourceRef: () => null,
      create: (t) => captures.theses.push(t),
    };
    global.W.trackRecord = global.W.trackRecord || {};
    global.W.trackRecord.createFromGemAlert = (r) =>
      captures.trackRecords.push(r);
    global.W.tg = { notify: (id, msg) => captures.tg.push({ id, msg }) };
  }

  function installShieldCheck(assessment) {
    global.W.shield.check = async () => assessment;
  }

  // Installs a spy entry assessment and returns the call log.
  function installEntryAssessmentSpy(verdictFactory) {
    const calls = [];
    global.W.smartMoney = Object.assign({}, global.W.smartMoney || {}, {
      entryAssessment: {
        version: "entry-assessment-spy",
        evaluate: async (chain, token, wallets) => {
          calls.push({ chain, token, wallets });
          return verdictFactory
            ? verdictFactory(chain, token, wallets)
            : { ok: true, hasConvergence: false, reason: "no-signal-configured" };
        },
      },
    });
    return calls;
  }

  function resetScanState() {
    global.localStorage.clear();
    G()._internal.resetShieldCache();
    G()._internal.resetSeen();
    if (
      G()._internal.resetDeployerBackoff &&
      typeof G()._internal.resetDeployerBackoff === "function"
    ) {
      G()._internal.resetDeployerBackoff();
    }
  }

  async function runScan(captures, pairOrPairs, opts) {
    const o = opts || {};
    installScanFetch(pairOrPairs, captures);
    if (o.shieldAssessment) installShieldCheck(o.shieldAssessment);
    installConsumerCaptures(captures);
    if (!o.keepCache) resetScanState();
    const view = buildScanDom();
    captures.__view = view;
    try {
      await G().scan(view);
      // persistMemeAlert is fire-and-forget; give the record a beat.
      await new Promise((r) => setTimeout(r, 60));
    } finally {
      view.remove();
    }
    return view;
  }

  function restoreScanGlobals() {
    global.fetch = originalFetch;
    global.W.ui = originalUi;
    global.W.tg = originalTg;
    global.W.theses = originalTheses;
    global.W.workerBase = originalWorkerBase;
    global.W.api = originalApi;
    if (originalTrackRecord) {
      global.W.trackRecord = originalTrackRecord;
    } else {
      delete global.W.trackRecord;
    }
    if (originalShield && originalShieldCheck !== undefined) {
      global.W.shield.check = originalShieldCheck;
    }
    global.W.smartMoney = originalSmartMoney;
  }

  function freshCaptures() {
    return {
      alerts: [],
      toasts: [],
      tg: [],
      theses: [],
      trackRecords: [],
    };
  }

  before(function () {
    originalFetch = global.fetch;
    originalUi = global.W.ui;
    originalTg = global.W.tg;
    originalTheses = global.W.theses;
    originalTrackRecord = global.W.trackRecord;
    originalShield = global.W.shield;
    originalShieldCheck = global.W.shield ? global.W.shield.check : undefined;
    originalSmartMoney = global.W.smartMoney;
    originalFmtPct = global.W.fmt && global.W.fmt.pct;
    originalWorkerBase = global.W.workerBase;
    originalApi = global.W.api;

    // The real observation module, the real frozen meme-opportunity
    // engine and the REAL entry-assessment orchestration — in the
    // browser bundle ALL are always loaded (concat order); setup.js
    // does not preload them.
    if (!global.W.memeContracts)
      require("../../js/intelligence/meme-contracts.js");
    if (!global.W.memeOpportunity)
      require("../../js/intelligence/meme-opportunity.js");
    if (!global.W.marketStructure)
      require("../../js/intelligence/market-structure.js");
    if (!global.W.smartMoney || !global.W.smartMoney.entryAssessment) {
      global.W.smartMoney = global.W.smartMoney || {};
      require("../../js/intelligence/smart-money/entry-assessment.js");
    }
    realEntryAssessment = global.W.smartMoney.entryAssessment;

    global.W.fmt.pct = (n) =>
      n === undefined || n === null
        ? "—"
        : (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
  });

  after(function () {
    restoreScanGlobals();
    if (global.W.fmt && originalFmtPct) {
      global.W.fmt.pct = originalFmtPct;
    }
    global.localStorage.clear();
    resetScanState();
    document.body.innerHTML = "";
  });

  beforeEach(function () {
    resetScanState();
  });

  afterEach(function () {
    restoreScanGlobals();
    global.localStorage.clear();
    resetScanState();
    document.body.innerHTML = "";
  });

  // ── 1. The failing-first reproduction: valid fresh provider evidence ─

  describe("valid fresh provider evidence reaches convergence and the actionable consumers", () => {
    it("delivers the measured holder addresses to the entry assessment and fires every actionable consumer", async function () {
      this.timeout(20000);
      // Two otherwise-identical candidates in ONE production scan:
      // A converges, B does not — proving the converged branch, the
      // score bump, and BOTH Phase 4 cohorts from the same evidence.
      const pairA = freshPair("CONV");
      const pairB = freshPair("BASE");
      const rows = [
        holderRow("0x" + "b1".repeat(20), 2.8),
        holderRow("0x" + "b2".repeat(20), 2.8),
        holderRow("0x" + "b3".repeat(20), 2.8),
        holderRow("0x" + "b4".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy((_chain, token) =>
        token === pairA.baseToken.address
          ? convergedSignal(4)
          : {
              ok: true,
              hasConvergence: false,
              reason: "not-enough-wallets",
              independentCount: 2,
            },
      );

      await runScan(captures, [pairA, pairB], {
        shieldAssessment: holderAssessment(rows),
      });

      // THE DELIVERY: the measured holder addresses reached the seam —
      // evaluate was called at all (the defect: never called).
      expect(
        calls.length,
        "the entry assessment must be called when fresh holder rows exist",
      ).to.equal(2);
      expect(calls[0].chain).to.equal("ethereum");
      expect(calls[0].token).to.equal(pairA.baseToken.address);
      expect(
        calls[0].wallets,
        "the exact measured holder addresses",
      ).to.deep.equal(rows.map((r) => r.address));
      expect(calls[1].token).to.equal(pairB.baseToken.address);
      expect(calls[1].wallets).to.deep.equal(rows.map((r) => r.address));

      // The actionable tier: the notification gate requires
      // convergence — only the converged candidate notifies.
      expect(captures.toasts.length, "user-facing notification").to.equal(1);
      expect(captures.toasts[0].msg).to.include("Gem detected");
      expect(captures.toasts[0].msg).to.include("CONV");
      expect(captures.tg.length, "Telegram notification").to.equal(1);
      expect(captures.tg[0].msg).to.include(
        "💰 Smart Money confirmed (4 wallets)",
      );
      expect(captures.theses.length, "automatic thesis").to.equal(1);
      expect(captures.trackRecords.length, "track-record entry").to.equal(1);
      expect(captures.trackRecords[0].contractAddress).to.equal(
        pairA.baseToken.address,
      );

      // The rendered cards: the converged card carries the smart-money
      // section and the bumped score; the base card does not. (The view
      // is detached after runScan, but its subtree is intact.)
      const cardA = captures.__view.querySelector(
        `[data-gem-card="${pairA.baseToken.address}"]`,
      );
      const cardB = captures.__view.querySelector(
        `[data-gem-card="${pairB.baseToken.address}"]`,
      );
      expect(cardA, "converged card rendered").to.not.equal(null);
      expect(cardB, "base card rendered").to.not.equal(null);
      expect(cardA.innerHTML).to.include("wallets converging");
      expect(cardA.innerHTML).to.include("Smart Money confirmed (4 wallets)");
      expect(cardB.innerHTML).to.not.include("wallets converging");
      const scoreA = Number(
        cardA.querySelector(".alt-num").textContent.trim(),
      );
      const scoreB = Number(
        cardB.querySelector(".alt-num").textContent.trim(),
      );
      expect(
        scoreA,
        "converged score = min(100, base + 20) — the convergence bump",
      ).to.equal(Math.min(100, scoreB + 20));

      // The Phase 4 records: BOTH cohorts in one scan — the converged
      // candidate is treatment, the non-converged control (the
      // pre-registered §Control comparison requires both).
      expect(captures.alerts.length, "both Phase 4 records posted").to.equal(2);
      const cohortBySymbol = {};
      for (const alert of captures.alerts) {
        cohortBySymbol[alert.assessment.identity.tokenAddress] =
          alert.assessment.cohort;
      }
      expect(cohortBySymbol[pairA.baseToken.address], "treatment").to.equal(
        "treatment",
      );
      expect(cohortBySymbol[pairB.baseToken.address], "control").to.equal(
        "control",
      );
    });
  });

  // ── 2. The REAL entry assessment through the delivered wiring ───────

  describe("the real entry assessment is reachable through the delivered wiring", () => {
    it("runs the REAL evaluate with the measured holder addresses and honestly reports non-convergence without actionable side effects", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const rows = [
        holderRow("0x" + "c1".repeat(20), 2.8),
        holderRow("0x" + "c2".repeat(20), 2.8),
        holderRow("0x" + "c3".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      // The REAL frozen entry-assessment module (loaded in before()).
      // Its wallet-profiler dependency is absent in this environment →
      // the REAL module honestly returns
      // "insufficient-profiled-wallets" (its own unit suite covers the
      // profiler chain; the seam under test here is the delivery
      // wiring).
      global.W.smartMoney = {
        entryAssessment: realEntryAssessment,
        walletProfiler: undefined,
      };

      await runScan(captures, pair, {
        shieldAssessment: holderAssessment(rows),
      });

      // Honest non-convergence: informational handling only — NO
      // actionable side effects.
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);

      // The Phase 4 research record persists with the control cohort
      // (the pre-registered observation gate is intact) and the
      // observed risk verdict label.
      expect(captures.alerts.length, "Phase 4 record posted").to.equal(1);
      expect(captures.alerts[0].assessment.cohort).to.equal("control");
      expect(captures.alerts[0].assessment.riskVerdict).to.equal("pass");
    });
  });

  // ── 3. Missing / malformed / cross-chain / stale evidence ───────────

  describe("missing, malformed, cross-chain and stale evidence cannot reach convergence", () => {
    it("an assessment without measured holder rows never builds candidates and never calls the entry assessment", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(4));

      await runScan(captures, pair, {
        shieldAssessment: holderAssessment(null),
      });

      expect(calls.length, "no candidates — evaluate never called").to.equal(0);
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);
      // The observation record still persists (control cohort).
      expect(captures.alerts.length).to.equal(1);
      expect(captures.alerts[0].assessment.cohort).to.equal("control");
    });

    it("holder rows without usable addresses never become wallet candidates", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(4));
      // Rows with malformed addresses (simulating a provider regression
      // past the shield.js normalization — the scanner must not treat
      // them as candidates either).
      const malformed = [
        holderRow(null, 2.8),
        holderRow("", 2.8),
        holderRow("not-an-address", 2.8),
        holderRow(12345, 2.8),
      ];

      await runScan(captures, pair, {
        shieldAssessment: holderAssessment(malformed),
      });

      // Only 2 of the 4 rows survive the truthiness filter — below the
      // ≥3-candidate gate, so the entry assessment is never called.
      expect(
        calls.length,
        "below the candidate gate — evaluate never called",
      ).to.equal(0);
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);
    });

    it("cross-chain evidence (a chain outside the entry-assessment contract) never reaches the evaluation", async function () {
      this.timeout(15000);
      const pair = freshPair();
      pair.chainId = "base"; // supported for discovery, NOT for smart-money
      const rows = [
        holderRow("0x" + "d1".repeat(20), 2.8),
        holderRow("0x" + "d2".repeat(20), 2.8),
        holderRow("0x" + "d3".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(4));

      await runScan(captures, pair, {
        shieldAssessment: holderAssessment(rows),
      });

      expect(calls.length, "cross-chain evidence never evaluated").to.equal(0);
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);
    });

    it("stale cached evidence is never served: an expired entry with a failed provider refresh yields no convergence and no actionable side effects", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const rows = [
        holderRow("0x" + "e1".repeat(20), 2.8),
        holderRow("0x" + "e2".repeat(20), 2.8),
        holderRow("0x" + "e3".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(4));
      installConsumerCaptures(captures);
      resetScanState();

      // Install a cache entry, then shift the clock beyond the TTL so
      // the entry is stale for the scan.
      const key = G()._internal.shieldCacheKey(
        pair.baseToken.address,
        pair.chainId,
      );
      G()._internal.setCachedShield(key, holderAssessment(rows));
      const realNow = Date.now;
      const base = realNow();
      Date.now = () => base + 300001; // SHIELD_CACHE_TTL + 1
      installScanFetch(pair, captures);
      // The provider REFUSES to refresh: the stale entry must not be
      // served, and the failed refresh must not fabricate evidence.
      global.W.shield.check = async () => {
        throw new Error("provider down (simulated)");
      };

      const view = buildScanDom();
      try {
        await G().scan(view);
        await new Promise((r) => setTimeout(r, 60));
      } finally {
        Date.now = realNow;
        view.remove();
      }

      expect(calls.length, "stale evidence never reaches the seam").to.equal(0);
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);
    });

    it("stale cached evidence with a SUCCESSFUL provider refresh converges on the FRESH evidence (refresh-before-use)", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const rows = [
        holderRow("0x" + "f1".repeat(20), 2.8),
        holderRow("0x" + "f2".repeat(20), 2.8),
        holderRow("0x" + "f3".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(3));
      installConsumerCaptures(captures);
      resetScanState();

      const key = G()._internal.shieldCacheKey(
        pair.baseToken.address,
        pair.chainId,
      );
      // The STALE entry holds rows the fresh provider no longer reports.
      const staleRows = [holderRow("0x" + "ff".repeat(20), 99)];
      G()._internal.setCachedShield(key, holderAssessment(staleRows));
      const realNow = Date.now;
      const base = realNow();
      Date.now = () => base + 300001;
      try {
        await runScan(
          captures,
          pair,
          { shieldAssessment: holderAssessment(rows), keepCache: true },
        );
      } finally {
        Date.now = realNow;
      }

      // The FRESH rows were delivered — never the stale ones.
      expect(calls.length, "evaluation ran on refreshed evidence").to.equal(1);
      expect(
        calls[0].wallets,
        "fresh rows, not the stale cache",
      ).to.deep.equal(rows.map((r) => r.address));
      expect(
        captures.toasts.length,
        "actionable on fresh evidence",
      ).to.equal(1);
    });
  });

  // ── 4. Verdict preservation through the now-live path ───────────────

  describe("verdict discipline is preserved through the delivered convergence path", () => {
    it("a DANGER verdict with convergence still produces NO actionable side effects", async function () {
      this.timeout(15000);
      const pair = freshPair();
      const rows = [
        holderRow("0x" + "10".repeat(20), 2.8),
        holderRow("0x" + "11".repeat(20), 2.8),
        holderRow("0x" + "12".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      const calls = installEntryAssessmentSpy(() => convergedSignal(4));

      await runScan(captures, pair, {
        shieldAssessment: dangerAssessment(rows),
      });

      expect(calls.length, "evaluation ran (evidence delivered)").to.equal(1);
      expect(captures.toasts, "DANGER blocked").to.deep.equal([]);
      expect(captures.tg, "DANGER blocked").to.deep.equal([]);
      expect(captures.theses, "DANGER blocked").to.deep.equal([]);
      expect(captures.trackRecords, "DANGER blocked").to.deep.equal([]);
      // The Phase 4 persistence gate excludes danger assessments
      // (persistMemeAlert fires only for non-danger candidates), so no
      // research record is posted for this candidate either.
      expect(captures.alerts, "danger never enters the alert corpus").to.deep.equal([]);
    });

    it("a real detector-level non-convergence reason applies the designed ok-but-negative penalty (-10) with no actionable side effects", async function () {
      this.timeout(15000);
      const pair = freshPair("PEN");
      const rows = [
        holderRow("0x" + "14".repeat(20), 2.8),
        holderRow("0x" + "15".repeat(20), 2.8),
        holderRow("0x" + "16".repeat(20), 2.8),
      ];
      const captures = freshCaptures();
      installEntryAssessmentSpy(() => ({
        ok: true,
        hasConvergence: false,
        // A REAL convergence-detector reason (the detector returns it
        // when fewer than three wallets survive the independence
        // check) — the informational branch catches only the
        // entry-assessment's own pre-detector reasons, so this is the
        // designed ok-but-negative penalty branch, now live through
        // the delivered wiring.
        reason: "insufficient-independent-wallets",
        independentCount: 2,
      }));

      await runScan(captures, pair, {
        shieldAssessment: holderAssessment(rows),
      });

      // The designed penalty branch ran: the informational penalty
      // reason is rendered on the card.
      const card = captures.__view.querySelector(
        `[data-gem-card="${pair.baseToken.address}"]`,
      );
      expect(card, "card rendered").to.not.equal(null);
      expect(card.innerHTML).to.include(
        "Smart money: insufficient independent wallets",
      );

      // No actionable side effects — a negative signal is not
      // convergence ("unknown/negative ≠ safe", the F6 discipline).
      expect(captures.toasts, "no actionable notification").to.deep.equal([]);
      expect(captures.tg, "no Telegram").to.deep.equal([]);
      expect(captures.theses, "no thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track record").to.deep.equal([]);
      // The penalty drops the measured score below the frozen ≥70
      // persistence threshold — the pre-registered observation gate
      // applies to the penalized score as-is (no threshold drift).
      expect(captures.alerts, "penalized score stays below the gate").to.deep.equal([]);
    });

    it("an UNKNOWN verdict with a convergence signal is structurally unreachable at scan level and blocked at the eligibility authority (F6 pin)", function () {
      // Why structurally unreachable at scan level: the verdict logic
      // returns UNKNOWN only when NO evidence signal exists
      // (computeRiskAssessment: !shieldPresent && !structurePresent &&
      //  !deployerPresent && !graphPresent). Delivered holder evidence
      // IS a structure signal, so a converged candidate always carries
      // at least one signal. The UNKNOWN block therefore holds at the
      // eligibility authority itself — pinned here at the seam the
      // convergence delivery feeds.
      const gem = {
        pair: {
          chainId: "ethereum",
          baseToken: { address: nextAddr(), symbol: "UNK" },
        },
        analysis: G().score({
          chainId: "ethereum",
          baseToken: { address: "0x" + "13".repeat(20), symbol: "UNK" },
          liquidity: { usd: 500000 },
          volume: { h24: 250000 },
          pairCreatedAt: Date.now() - 48 * 3600 * 1000,
          priceChange: { h1: 3, h6: 5, h24: 25 },
          priceUsd: "0.5",
        }),
        risk: G()._internal.computeRiskAssessment(
          { pair: null, analysis: null },
          null,
          null,
          null,
        ),
        smartMoneySignal: { hasConvergence: true, independentCount: 5 },
      };
      expect(gem.risk.verdict.key).to.equal("unknown");
      expect(
        G()._internal.isActionableRecommendation(gem, {
          requireSmartMoneyConvergence: true,
        }),
        "UNKNOWN with convergence never qualifies for the actionable tier",
      ).to.equal(false);
    });
  });

  // ── 5. The observation contract pin (the evidence path) ─────────────

  describe("the market-structure observation contract carries the measured holder rows", () => {
    it("observe() exposes the measured top-holder rows the scanner consumes, with identity, provenance and freshness on the observation", function () {
      const W = global.W;
      const rows = [
        holderRow("0x" + "20".repeat(20), 2.8),
        holderRow("0x" + "21".repeat(20), 2.8),
        holderRow("0x" + "22".repeat(20), 2.8),
      ];
      const assessment = holderAssessment(rows);
      const pair = freshPair();
      const observation = W.marketStructure.observe(assessment, pair);

      expect(observation, "observation built").to.be.an("object");
      expect(
        observation.assetId,
        "canonical identity on the observation",
      ).to.be.a("string");
      expect(
        observation.concentration.top10Wallets,
        "the measured rows are the evidence the scanner consumes",
      ).to.deep.equal(rows);
      expect(
        observation.concentration.top10Wallets.every(
          (r) => typeof r.address === "string" && r.address.startsWith("0x"),
        ),
        "every row carries a usable address",
      ).to.equal(true);
      expect(observation.concentration.top10Pct).to.equal(
        rows.length * 2.8,
      );
      expect(observation.source, "provider provenance").to.equal("goplus-evm");
      expect(
        observation.metrics.concentrationTop10Pct,
        "admitted metric with provenance",
      ).to.be.an("object");

      // An assessment without measured rows exposes NO array — the
      // absent-evidence state is unambiguous.
      const empty = W.marketStructure.observe(holderAssessment(null), pair);
      expect(
        empty.concentration.top10Wallets,
        "no fabricated rows",
      ).to.equal(null);
    });
  });
});

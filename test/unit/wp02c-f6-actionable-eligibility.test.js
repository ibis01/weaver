'use strict';

// WP-02C F6 closure — UNKNOWN risk can no longer pass the notification gate.
//
// Receipted finding F6: the discovery notification gate relied on
//   !isDanger && !hasCriticalEvidenceGap(g.analysis)
// which reads as "not PROVEN dangerous". Independent execution with a
// score of 80, complete heuristic inputs and smart-money convergence
// established the defect semantics:
//   PASS    → notification permitted   (correct)
//   DANGER  → notification blocked     (correct)
//   UNKNOWN → notification permitted   (DEFECT — "unknown ≠ safe",
//                                      docs/product-boundary.md §2.6)
// A MISSING or malformed risk object passed the same gate.
//
// The authorized closure establishes ONE explicit actionable-eligibility
// authority (W.gems._internal.isActionableRecommendation) built on the
// existing canonical intelligence contracts and applies it to the single
// notification gate behind which all four recommendation consumers sit
// (user-facing discovery notification, Telegram message, automatic
// thesis, track-record entry). The Phase 4 research persistence keeps
// its PRE-REGISTERED observation gate verbatim (the §Control cohort
// requires non-converged records) — its records are observation data,
// now explicitly labeled with the risk verdict observed at record time,
// and are never promoted into actionable recommendations.
//
// These tests run against the REAL modules (no mocks of the units under
// test). The scan-level test drives the real _scanImpl pipeline through
// the same DOM/fetch harness the WP-02A integration suite uses.

const { expect } = require("chai");

describe("WP-02C F6 — actionable-recommendation eligibility", () => {
  const G = () => global.W.gems;
  const computeRisk = () => G()._internal.computeRiskAssessment;
  const eligible = () => G()._internal.isActionableRecommendation;
  const criticalGap = () => G()._internal.hasCriticalEvidenceGap;

  // A complete-inputs candidate: measured liquidity/volume/age/momentum,
  // heuristic score 80, no data gaps (the mandate's reproduction shape,
  // probed against the real score()).
  const GEM = () => {
    const pair = {
      chainId: "ethereum",
      baseToken: { address: "0x" + "aa".repeat(20), symbol: "MOM" },
      liquidity: { usd: 500000 },
      volume: { h24: 250000 },
      pairCreatedAt: Date.now() - 48 * 3600 * 1000,
      priceChange: { h1: 3, h6: 5, h24: 25 },
      priceUsd: "0.5",
    };
    return {
      pair,
      analysis: G().score(pair),
      smartMoneySignal: { hasConvergence: true, independentCount: 3 },
    };
  };

  const CLEAN_SHIELD = () => ({
    ok: true,
    riskScore: 0,
    honeypot: false,
    ownerCanMint: false,
    liquidityLocked: true,
    sellTax: null,
    buyTax: null,
    ownerBalancePct: null,
    notAssessed: [],
  });

  const DANGER_SHIELD = () => ({
    ...CLEAN_SHIELD(),
    honeypot: true,
    riskScore: 100,
  });

  // ── 1. The reproduction, against the real published functions ────

  describe("reproduction of the receipted defect (pre-correction gate semantics)", () => {
    it("UNKNOWN risk with complete inputs, score ≥70 and convergence satisfied the old gate — the corrected authority blocks it", () => {
      const g = GEM();
      g.risk = computeRisk()(g, null, null, null); // no evidence at all
      expect(g.risk.verdict.key, "verdict is UNKNOWN").to.equal("unknown");
      expect(criticalGap()(g.analysis), "evidence complete").to.equal(false);
      // The mandate's reproduction shape measures a HEURISTIC score of 80
      // (probed against the real score()); when the frozen engine overlay
      // is loaded (the browser bundle always loads it) the final score is
      // the engine's — the eligibility semantics are identical either way.
      expect(g.analysis.score, "score above the frozen ≥70 gate").to.be.at.least(70);
      expect(g.smartMoneySignal.hasConvergence).to.equal(true);

      // The pre-correction gate expression, evaluated against the REAL
      // assessment objects: "not proven dangerous" permitted UNKNOWN.
      const isDanger = g.risk && g.risk.verdict.key === "danger";
      const oldGateDecision = !isDanger && !criticalGap()(g.analysis);
      expect(oldGateDecision, "the old gate permitted UNKNOWN").to.equal(true);

      // The corrected authority denies it.
      expect(
        eligible()(g, { requireSmartMoneyConvergence: true }),
        "the corrected authority blocks UNKNOWN",
      ).to.equal(false);
    });

    it("a MISSING risk object also passed the old gate; the corrected authority blocks it", () => {
      const g = GEM();
      g.risk = null;
      const isDanger = g.risk && g.risk.verdict && g.risk.verdict.key === "danger";
      const oldGateDecision =
        !isDanger && !criticalGap()(g.analysis) && g.analysis.score >= 70;
      expect(oldGateDecision, "the old gate permitted a missing risk").to.equal(true);
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });
  });

  // ── 2. The eligibility matrix (the corrected contract) ───────────

  describe("the actionable-eligibility contract", () => {
    function withRisk(shieldArgs, mutate) {
      const g = GEM();
      // (shield, observation, graphReport) — exactly the scan's call shape.
      g.risk = computeRisk()(g, ...(shieldArgs || []));
      if (mutate) mutate(g);
      return g;
    }

    it("a valid PASS verdict with complete evidence, score ≥70 and convergence qualifies", () => {
      const g = withRisk([CLEAN_SHIELD(), null, null]);
      expect(g.risk.verdict.key).to.equal("pass");
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(true);
    });

    it("the existing CAUTION policy is preserved: a CAUTION verdict qualifies exactly like PASS", () => {
      // Measured 75% concentration → concentrationExtreme (25) → CAUTION.
      const observation = {
        concentration: { top10Pct: 75, status: "concentrated" },
        liquidity: { usd: 500000, status: "unknown" },
        flags: {},
        holderCount: null,
        source: "test",
        metrics: {},
      };
      const g = withRisk([CLEAN_SHIELD(), observation, null]);
      expect(g.risk.verdict.key, "caution verdict").to.equal("caution");
      expect(g.risk.risk, "weight preserved").to.equal(25);
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(true);
    });

    it("DANGER stays blocked (with convergence present)", () => {
      const g = withRisk([DANGER_SHIELD(), null, null]);
      expect(g.risk.verdict.key).to.equal("danger");
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("UNKNOWN never qualifies", () => {
      const g = withRisk([null, null, null]);
      expect(g.risk.verdict.key).to.equal("unknown");
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("a MISSING risk object never qualifies", () => {
      const g = GEM();
      g.risk = null;
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("a MALFORMED risk object never qualifies", () => {
      const g = GEM();
      g.risk = { risk: 0, flags: [] }; // no verdict
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
      g.risk = { verdict: { key: "pass" }, version: "risk-v1", shieldPresent: true, structurePresent: false, deployerPresent: false, graphPresent: false };
      // verdict valid, but analysis missing → score unknown → blocked.
      g.analysis = null;
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("a stale-methodology verdict never qualifies (temporal/methodology currency)", () => {
      const g = withRisk([CLEAN_SHIELD(), null, null]);
      g.risk = { ...g.risk, version: "risk-v0-legacy" };
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("a critical evidence gap never qualifies (completeness contract unchanged)", () => {
      const g = withRisk([CLEAN_SHIELD(), null, null]);
      g.analysis = { ...g.analysis, dataGaps: ["age"] };
      expect(criticalGap()(g.analysis)).to.equal(true);
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("a verdict with no available evidence source never qualifies (defensive pin)", () => {
      const g = withRisk([CLEAN_SHIELD(), null, null]);
      g.risk = {
        ...g.risk,
        shieldPresent: false,
        structurePresent: false,
        deployerPresent: false,
        graphPresent: false,
      };
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("the frozen ≥70 score threshold is preserved exactly (69 out, 70 in, string 80 in, unknown out)", () => {
      const mk = (score) => {
        const g = withRisk([CLEAN_SHIELD(), null, null]);
        g.analysis = { ...g.analysis, score };
        return g;
      };
      expect(eligible()(mk(69), { requireSmartMoneyConvergence: true })).to.equal(false);
      expect(eligible()(mk(70), { requireSmartMoneyConvergence: true })).to.equal(true);
      expect(eligible()(mk(100), { requireSmartMoneyConvergence: true })).to.equal(true);
      // Canonical strict parsing: a clean numeric string is a measured score.
      expect(eligible()(mk("80"), { requireSmartMoneyConvergence: true })).to.equal(true);
      // Missing / malformed / boolean scores are unknown — never qualify.
      expect(eligible()(mk(null), { requireSmartMoneyConvergence: true })).to.equal(false);
      expect(eligible()(mk(NaN), { requireSmartMoneyConvergence: true })).to.equal(false);
      expect(eligible()(mk(true), { requireSmartMoneyConvergence: true })).to.equal(false);
      expect(eligible()(mk("80abc"), { requireSmartMoneyConvergence: true })).to.equal(false);
    });

    it("smart-money convergence is required only where the consuming gate requires it", () => {
      const g = withRisk([CLEAN_SHIELD(), null, null]);

      g.smartMoneySignal = null;
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
      // The research-persistence-adjacent consumers that must not demand
      // convergence (none in the actionable tier today) can call without
      // the requirement:
      expect(eligible()(g, {})).to.equal(true);

      g.smartMoneySignal = { hasConvergence: true };
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(true);

      // Strict boolean semantics: a truthy non-true value is not convergence.
      g.smartMoneySignal = { hasConvergence: "true" };
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
      g.smartMoneySignal = { hasConvergence: 1 };
      expect(eligible()(g, { requireSmartMoneyConvergence: true })).to.equal(false);
    });
  });

  // ── 3. Scan-level wiring (real _scanImpl through the DOM harness) ─

  describe("scan wiring — the notification tier and the Phase 4 record", () => {
    let originalFetch, originalUi, originalApi, originalWorkerBase;
    let originalTheses, originalTrackRecord, originalTg;

    const ADDR = "0x" + "aa".repeat(20);

    // The REAL frozen meme-opportunity engine (its assessment object is
    // what persistMemeAlert records) and the REAL market-structure
    // observation module — in the real browser bundle BOTH are ALWAYS
    // loaded (concat order). setup.js does not preload them, so their
    // presence would otherwise depend on which suites ran earlier
    // (observed: gems-market-structure.test.js force-loads
    // market-structure.js, changing this suite's behavior between the
    // isolated and full runs). Loaded ONCE for this describe: a
    // save/restore cycle cannot re-attach a cached require (the module
    // IIFE does not re-run), so re-loading per test would silently leave
    // the namespaces undefined after the first restore.
    before(function () {
      if (!global.W.memeContracts)
        require("../../js/intelligence/meme-contracts.js");
      if (!global.W.memeOpportunity)
        require("../../js/intelligence/meme-opportunity.js");
      if (!global.W.marketStructure)
        require("../../js/intelligence/market-structure.js");
    });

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

    function installScanFetch(captures) {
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
            tokens: [
              {
                address: ADDR,
                chainId: "ethereum",
                symbol: "MOM",
                liquidity: 500000,
                volume24h: 250000,
                pairCreatedAt: Date.now() - 48 * 3600 * 1000,
                priceChange: { h1: 3, h6: 5, h24: 25 },
                priceUsd: "0.5",
                sources: ["worker-snapshot"],
              },
            ],
            _meta: { methodologyVersion: "discovery-v3" },
          });
        }
        if (u.includes("token-boosts")) return reply(200, []);
        if (u.includes("token-profiles")) return reply(200, []);
        if (u.includes("/latest/dex/tokens/")) return reply(200, { pairs: [] });
        if (u.includes("/latest/dex/search")) return reply(200, { pairs: [] });
        // The Shield providers are DOWN in this scenario: the shield
        // assessment fails closed → { error: true } → risk UNKNOWN.
        if (/goplus|honeypot|rugcheck|shield/i.test(u)) {
          captures.shieldAttempts.push(u);
          throw new Error("provider down (simulated)");
        }
        if (u.includes("/meme/alert")) {
          captures.alerts.push(JSON.parse((init && init.body) || "{}"));
          return reply(200, { ok: true });
        }
        throw new Error("unexpected fetch: " + u);
      };
    }

    beforeEach(async function () {
      originalFetch = global.fetch;
      originalUi = global.W.ui;
      originalApi = global.W.api;
      originalWorkerBase = global.W.workerBase;
      originalTheses = global.W.theses;
      originalTrackRecord = global.W.trackRecord;
      originalTg = global.W.tg;

      global.W.api = Object.assign({}, global.W.api, {
        trending: async () => ({ coins: [] }),
      });
      global.W.workerBase = "https://worker.test";
      global.W.theses = {
        findBySourceRef: () => null,
        create: () => (this.__thesisCreated = true),
      };
      if (global.W.trackRecord) {
        global.W.trackRecord = Object.assign({}, global.W.trackRecord, {
          createFromGemAlert: () => {},
        });
      }
      global.W.tg = { notify: () => {} };
      global.localStorage.clear();
      G()._internal.resetShieldCache();
      G()._internal.resetSeen();
      G()._internal.resetDeployerBackoff();
    });

    afterEach(function () {
      global.fetch = originalFetch;
      global.W.ui = originalUi;
      global.W.api = originalApi;
      global.W.workerBase = originalWorkerBase;
      global.W.theses = originalTheses;
      global.W.trackRecord = originalTrackRecord;
      global.W.tg = originalTg;
      global.localStorage.clear();
      G()._internal.resetShieldCache();
      G()._internal.resetSeen();
      document.body.innerHTML = "";
    });

    it("an UNKNOWN-risk complete high-scoring candidate renders honestly, persists its Phase 4 observation record (labeled), and produces NO actionable side effects", async function () {
      this.timeout(10000);
      const captures = { shieldAttempts: [], alerts: [], toasts: [], tg: [], theses: [], trackRecords: [] };

      global.W.ui = {
        spinner: () => "<spinner>",
        empty: (icon, title, note) => '<div class="empty">' + String(title) + "</div>",
        toast: (msg, kind, ms) => captures.toasts.push(String(msg)),
        modal: () => {},
      };
      global.W.theses = {
        findBySourceRef: () => null,
        create: (t) => captures.theses.push(t),
      };
      if (global.W.trackRecord) {
        global.W.trackRecord = Object.assign({}, global.W.trackRecord, {
          createFromGemAlert: (r) => captures.trackRecords.push(r),
        });
      }
      global.W.tg = { notify: (id, msg) => captures.tg.push({ id, msg }) };
      installScanFetch(captures);

      const view = buildScanDom();
      await global.W.gems.scan(view);
      // persistMemeAlert is fire-and-forget; give the record a beat.
      await new Promise((r) => setTimeout(r, 60));

      // 1. The candidate renders with the honest UNKNOWN risk badge.
      const card = view.querySelector(`[data-gem-card="${ADDR}"]`);
      expect(card, "card rendered").to.not.equal(null);
      expect(card.innerHTML).to.include("Unverified");

      // 2. NO actionable side effects — the corrected eligibility blocks
      //    the whole notification tier for UNKNOWN risk.
      expect(captures.toasts, "no toast").to.deep.equal([]);
      expect(captures.tg, "no Telegram message").to.deep.equal([]);
      expect(captures.theses, "no automatic thesis").to.deep.equal([]);
      expect(captures.trackRecords, "no track-record entry").to.deep.equal([]);

      // 3. The Phase 4 research record STILL persists (the pre-registered
      //    §Control cohort is preserved) — and is now explicitly labeled
      //    with the risk verdict observed at record time.
      expect(captures.alerts.length, "Phase 4 record posted").to.equal(1);
      expect(captures.alerts[0].assessment.cohort).to.equal("control");
      expect(captures.alerts[0].assessment.riskVerdict).to.equal("unknown");

      // 4. The shield outage was measured (fail-closed, not fabricated).
      expect(captures.shieldAttempts.length).to.be.greaterThan(0);
    });

    it("a healthy-shield candidate keeps its MEASURED verdict, posts its labeled Phase 4 record, and the notification tier stays convergence-gated", async function () {
      // Delivery reality (documented, not altered by WP-02C F6): the
      // smart-money convergence signal reaches the scan gate through the
      // observation's holder array (js/features/gems.js —
      // Array.isArray(observation.holders)); the market-structure
      // observation contract does not carry that array, so the wired
      // pipeline cannot deliver hasConvergence today. This test pins the
      // HONEST reachable behavior for a fully healthy candidate: a
      // measured PASS verdict, a labeled research record, and NO
      // notification-tier side effects (the tier requires the
      // convergence input the pipeline does not deliver — the same
      // behavior as before the correction; the eligibility semantics
      // themselves are pinned by the matrix above).
      this.timeout(10000);
      const captures = { shieldAttempts: [], alerts: [], toasts: [], tg: [], theses: [], trackRecords: [] };

      global.W.ui = {
        spinner: () => "<spinner>",
        empty: (icon, title, note) => '<div class="empty">' + String(title) + "</div>",
        toast: (msg, kind, ms) => captures.toasts.push(String(msg)),
        modal: () => {},
      };
      global.W.theses = {
        findBySourceRef: () => null,
        create: (t) => captures.theses.push(t),
      };
      if (global.W.trackRecord) {
        global.W.trackRecord = Object.assign({}, global.W.trackRecord, {
          createFromGemAlert: (r) => captures.trackRecords.push(r),
        });
      }
      global.W.tg = { notify: (id, msg) => captures.tg.push({ id, msg }) };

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
            tokens: [
              {
                address: ADDR,
                chainId: "ethereum",
                symbol: "MOM",
                // Strong enough that the frozen engine's security-adjusted
                // overlay stays ≥70 with the measured-clean shield
                // (heuristic 87 → final overlay 72, probed).
                liquidity: 1000000,
                volume24h: 3000000,
                pairCreatedAt: Date.now() - 36 * 3600 * 1000,
                priceChange: { h1: 12, h6: 18, h24: 55 },
                priceUsd: "0.5",
                sources: ["worker-snapshot"],
              },
            ],
            _meta: { methodologyVersion: "discovery-v3" },
          });
        }
        if (/goplus|honeypot|rugcheck|shield/i.test(u)) {
          captures.shieldAttempts.push(u);
          // A healthy GoPlus answer: measured clean security + holders.
          return reply(200, {
            code: 1,
            result: {
              [ADDR.toLowerCase()]: {
                token_name: "Momentum",
                token_symbol: "MOM",
                buy_tax: "0",
                sell_tax: "0",
                is_honeypot: "0",
                is_mintable: "0",
                is_proxy: "0",
                owner_percent: "0",
                top_10_holder_rate: "0.30",
                holder_count: "1200",
                holders: [
                  { address: "0x" + "11".repeat(20), percent: "0.30", is_contract: "0", is_locked: "0" },
                  { address: "0x" + "22".repeat(20), percent: "0.12", is_contract: "0", is_locked: "0" },
                  { address: "0x" + "33".repeat(20), percent: "0.10", is_contract: "0", is_locked: "0" },
                ],
                lp_holders: [{ address: "0x" + "44".repeat(20), percent: "0.98", is_locked: "1" }],
              },
            },
          });
        }
        if (u.includes("/meme/alert")) {
          captures.alerts.push(JSON.parse((init && init.body) || "{}"));
          return reply(200, { ok: true });
        }
        if (u.includes("token-boosts")) return reply(200, []);
        if (u.includes("token-profiles")) return reply(200, []);
        if (u.includes("/latest/dex/tokens/")) return reply(200, { pairs: [] });
        if (u.includes("/latest/dex/search")) return reply(200, { pairs: [] });
        throw new Error("unexpected fetch: " + u);
      };

      const view = buildScanDom();
      await global.W.gems.scan(view);
      await new Promise((r) => setTimeout(r, 60));

      const card = view.querySelector(`[data-gem-card="${ADDR}"]`);
      expect(card, "card rendered").to.not.equal(null);
      // The healthy shield lands and the verdict is MEASURED — the
      // fixture's holder concentration (52% = the measured top-10 sum)
      // + the unavailable sell simulation produce the honest CAUTION
      // verdict (risk 25 = concentrationHigh 15 + simulationUnavailable 10,
      // weights unchanged). Deterministically NOT UNKNOWN.
      expect(card.innerHTML).to.include("Caution · risk 25");
      expect(card.innerHTML).to.include("verdict-caution");
      expect(card.innerHTML).to.not.include("Unverified");
      expect(card.innerHTML).to.include("Top 10 hold 52.0%");
      expect(captures.shieldAttempts.length).to.be.greaterThan(0);

      // The notification tier stays convergence-gated: without the
      // convergence input the pipeline does not deliver, no actionable
      // side effects occur (behavior identical before and after the F6
      // correction — the gate condition, not the delivery, was fixed).
      expect(captures.toasts, "no toast without convergence").to.deep.equal([]);
      expect(captures.tg, "no Telegram without convergence").to.deep.equal([]);
      expect(captures.theses, "no thesis without convergence").to.deep.equal([]);
      expect(captures.trackRecords, "no track-record without convergence").to.deep.equal([]);

      // The Phase 4 record posts (the pre-registered cohort — its own
      // observation gate, score ≥ 70 with the frozen engine's final
      // overlay) and is now labeled with the measured risk verdict at
      // record time.
      expect(captures.alerts.length, "Phase 4 record posted").to.equal(1);
      expect(captures.alerts[0].assessment.cohort).to.equal("control");
      expect(captures.alerts[0].assessment.riskVerdict).to.equal("caution");
    });
  });
});

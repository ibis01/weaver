// test/e2e/wp02c-browser-acceptance.spec.js
//
// WP-02C browser acceptance — the final numeric integrity gate.
//
// These tests drive the REAL regenerated bundle (dist/bundle.js served
// by the static server) through its real scan paths. Only the wire is
// faked (Playwright route interception, LIFO over the hermetic fixture):
// the app runs its real provider-fetch boundary, its real schema
// validation, its real gems/shield normalization and its real run-metrics
// receipts. A provider outage is simulated, never depended on.
//
// Receipted scenario set (12) + the WP-02C F4 extensions (13-15):
//   1  healthy scan                      9  incomplete high-scoring never promoted
//   2  confirmed-empty                   10 alert persistence + reuse
//   3  partial outage                    11 cache/serialization/reload survival
//   4  total outage                      12 metrics isolation between scans
//   5  malformed snapshot
//   6  unknown liquidity (F2 shape)
//   7  verified zero (live wire)
//   8  worker-normalized zero
//   13 unknown tax never renders 0.0% (F4, Shield page)
//   14 unknown concentration never fabricates "0 holders" (F4)
//   15 known high risk stays correctly represented (methodology preserved)

const { test, expect } = require("./fixtures");

const WORKER = "weaver-proxy.ibis01-weaver.workers.dev";
const ADDR_OK = "0x" + "a1".repeat(20);
const ADDR_ZERO = "0x" + "b2".repeat(20);
const ADDR_UNKNOWN = "0x" + "c3".repeat(20);
const ADDR_HONEYPOT = "0x" + "d4".repeat(20);
const ADDR_ZERO_LIVE = "0x" + "e5".repeat(20);
const ADDR_HIGH_SCORE_GAP = "0x" + "f6".repeat(20);

// ── Payload builders (provider-shaped) ─────────────────

const SNAPSHOT_TOKEN = (over = {}) => ({
  address: ADDR_OK,
  chainId: "ethereum",
  symbol: "HEAL",
  priceUsd: 0.5,
  liquidity: 500000,
  volume24h: 250000,
  pairCreatedAt: Date.now() - 48 * 3600 * 1000,
  priceChange: { h1: 1, h6: 2, h24: 5 },
  sources: ["worker-snapshot"],
  ...over,
});

// The momentum variant measures an engine score of 78 (probed) — above
// the ≥70 alert-persistence gate with complete evidence.
const ALERT_TOKEN = (over = {}) =>
  SNAPSHOT_TOKEN({
    symbol: "MOM",
    priceChange: { h1: 3, h6: 5, h24: 25 },
    ...over,
  });

const snapshotRoute = (tokens, meta = {}) =>
  `{"tokens": ${JSON.stringify(tokens)}, "_meta": ${JSON.stringify({
    generatedAt: Date.now(),
    staleAfter: Date.now() + 15 * 60 * 1000,
    ...meta,
  })}}`;

const GOPLUS_RESULT = (over = {}) => ({
  code: 1,
  result: {
    [ADDR_OK.toLowerCase()]: {
      token_name: "Healthy",
      token_symbol: "HEAL",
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
      ],
      lp_holders: [{ address: "0x" + "33".repeat(20), percent: "0.98", is_locked: "1" }],
      ...over,
    },
  },
});

const goplusFor = (addr, over = {}) => ({
  code: 1,
  result: {
    [addr.toLowerCase()]: {
      token_name: "Token",
      token_symbol: "T",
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
      ],
      lp_holders: [{ address: "0x" + "33".repeat(20), percent: "0.98", is_locked: "1" }],
      ...over,
    },
  },
});

// Dexscreener dispatcher: every live-fallback endpoint gets its real
// response shape (boosts/profiles are arrays; search/tokens are
// pair-list envelopes), so the live path exercises its real schemas.
async function stubDex(page, { boosts = [], profiles = [], search = [], pairs = null } = {}) {
  await page.route("**/api.dexscreener.com/**", (route) => {
    const url = route.request().url();
    let body;
    if (url.includes("/token-boosts/latest/v1")) body = boosts;
    else if (url.includes("/token-profiles/latest/v1")) body = profiles;
    else if (url.includes("/latest/dex/search")) body = { pairs: search };
    else if (url.includes("/latest/dex/tokens/")) body = pairs === null ? { pairs: [] } : pairs;
    else body = { pairs: [] };
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

async function stubGoplus(page, resultMap) {
  // resultMap: address(lower) -> {body, status} — served on BOTH hops
  // (worker proxy + direct) so the request pattern is path-independent.
  await page.route(`**/${WORKER}/goplus/**`, (route) => {
    const url = new URL(route.request().url());
    const addr = (url.searchParams.get("contract_addresses") || "").toLowerCase();
    const entry = resultMap[addr] || { body: { code: 0, message: "no data" }, status: 200 };
    route.fulfill({ status: entry.status, contentType: "application/json", body: JSON.stringify(entry.body) });
  });
  await page.route("**/api.gopluslabs.io/**", (route) => {
    const url = new URL(route.request().url());
    const addr = (url.searchParams.get("contract_addresses") || "").toLowerCase();
    const entry = resultMap[addr] || { body: { code: 0, message: "no data" }, status: 200 };
    route.fulfill({ status: entry.status, contentType: "application/json", body: JSON.stringify(entry.body) });
  });
}

async function stubAlerts(page) {
  const posted = [];
  await page.route(`**/${WORKER}/meme/alert`, (route) => {
    posted.push(JSON.parse(route.request().postData() || "{}"));
    route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  });
  return posted;
}

async function stubDeployerFail(page) {
  await page.route(`**/${WORKER}/helius/deployer`, (route) => route.abort());
  await page.route(`**/${WORKER}/etherscan/deployer`, (route) => route.abort());
}

// Boot the app directly on the Discover view and run one scan.
async function scanGems(page) {
  await page.goto("/#/gems");
  await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
  // The acceptance scenarios score candidates with unknown inputs —
  // lower the render min-score gate so incomplete candidates stay
  // visible (that visibility IS the Phase D contract under test).
  await page.selectOption("#g-min", "0");
  await page.click("#g-go");
}

async function shieldScan(page, address, chain = "ethereum") {
  await page.goto("/#/shield");
  await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
  await page.fill("#sh-addr", address);
  await page.selectOption("#sh-chain", chain);
  await page.click("#sh-go");
}

const providerCounterTotal = (receipt, suffix) =>
  Object.keys(receipt && receipt.measured ? receipt.measured.counters : {})
    .filter((k) => k.startsWith("scan:provider:") && k.endsWith(":" + suffix))
    .reduce((s, k) => s + receipt.measured.counters[k], 0);

// ══════════════════════════════════════════════════════
// 1–9: discovery scan scenarios
// ══════════════════════════════════════════════════════

test.describe("WP-02C browser acceptance — discovery scan", () => {
  test.beforeEach(async ({ page }) => {
    await stubDeployerFail(page);
  });

  test("1 — healthy scan renders the measured pipeline and no fabricated gaps", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: snapshotRoute([SNAPSHOT_TOKEN()]) }),
    );
    await stubDex(page);
    await stubGoplus(page, { [ADDR_OK.toLowerCase()]: { body: GOPLUS_RESULT(), status: 200 } });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_OK}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).not.toContainText("provisional — incomplete evidence");
    await expect(card).not.toContainText("Data gaps");
    // Measured liquidity renders as a number, not the unknown dash.
    await expect(card).toContainText("$500.0K");
    // The real shield assessment landed (measured zero taxes stay zeros).
    await expect(card).toContainText("Shield:");
    // The measured coverage receipt card is rendered.
    await expect(page.locator(".stat", { hasText: "Run coverage (measured)" })).toBeVisible();
  });

  test("2 — a confirmed-empty snapshot is an honest empty result, never fabricated candidates", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: snapshotRoute([]) }),
    );
    await stubDex(page);
    await stubGoplus(page, {});
    await scanGems(page);
    await expect(page.locator("[data-gem-card]")).toHaveCount(0, { timeout: 20000 });
    const receipt = await page.evaluate(() => {
      const r = window.W.gems.lastRunMetrics();
      return r ? { measured: { counters: r.measured.counters } } : null;
    });
    expect(receipt).toBeTruthy();
    expect(providerCounterTotal(receipt, "confirmed-empty")).toBeGreaterThan(0);
  });

  test("3 — a partial outage (shield unavailable) keeps the candidate visible and honestly flagged", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: snapshotRoute([SNAPSHOT_TOKEN()]) }),
    );
    await stubDex(page);
    // Both GoPlus hops fail — shield enrichment is honestly unavailable.
    await page.route(`**/${WORKER}/goplus/**`, (route) => route.abort());
    await page.route("**/api.gopluslabs.io/**", (route) => route.abort());

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_OK}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Shield: check failed — verify manually");
    // No fabricated tax or safety conclusion appears anywhere.
    await expect(card).not.toContainText("0.0%");
  });

  test("4 — a total outage degrades gracefully with no crash and measured unavailable outcomes", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) => route.abort());
    await page.route("**/api.dexscreener.com/**", (route) => route.abort());
    await scanGems(page);
    await expect(page.locator(".app")).toBeVisible({ timeout: 20000 });
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const r = window.W.gems.lastRunMetrics();
            return r ? r.name : null;
          }),
        { timeout: 15000 },
      )
      .toBe("gems-scan");
    const receipt = await page.evaluate(() => {
      const r = window.W.gems.lastRunMetrics();
      return r ? { measured: { counters: r.measured.counters } } : null;
    });
    expect(providerCounterTotal(receipt, "unavailable")).toBeGreaterThan(0);
  });

  test("5 — a malformed snapshot (token without address) is invalid and honestly handled", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: '{"tokens": [{"chainId": "ethereum"}]}',
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {});
    await scanGems(page);
    await expect(page.locator(".app")).toBeVisible({ timeout: 20000 });
    const receipt = await page.evaluate(() => {
      const r = window.W.gems.lastRunMetrics();
      return r ? { measured: { counters: r.measured.counters } } : null;
    });
    expect(receipt).toBeTruthy();
    expect(providerCounterTotal(receipt, "invalid")).toBeGreaterThan(0);
    // Schema rejection — the malformed token never becomes a candidate.
    await expect(page.locator(`[data-gem-card="${ADDR_OK}"]`)).toHaveCount(0);
  });

  test("6 — unknown liquidity ({usd: null} shape) stays unknown: provisional marker, em-dash, no rug reading", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([SNAPSHOT_TOKEN({ address: ADDR_UNKNOWN, symbol: "UNKN", liquidity: null })]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, { [ADDR_UNKNOWN.toLowerCase()]: { body: goplusFor(ADDR_UNKNOWN), status: 200 } });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("provisional — incomplete evidence");
    await expect(card).toContainText("liquidity");
    await expect(card).toContainText("not scored");
    // The unknown liquidity renders the em-dash sentinel in its own row
    // and never fabricates the micro-liquidity rug conclusion.
    const liqRow = card.locator(".kv-row", { hasText: "Liquidity / 24h Vol" });
    await expect(liqRow).toContainText("—");
    await expect(card).not.toContainText("Micro liquidity");
  });

  test("7 — a verified zero liquidity (live wire) keeps its REAL rug evidence", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) => route.abort());
    // The live fallback path: boosts derive the address set, the pairs
    // endpoint returns the provider-reported zero.
    await stubDex(page, {
      boosts: [{ tokenAddress: ADDR_ZERO_LIVE, totalBoosts: 3 }],
      pairs: [
        {
          chainId: "ethereum",
          dexId: "uniswap",
          url: `https://dexscreener.com/ethereum/${ADDR_ZERO_LIVE}`,
          pairAddress: ADDR_ZERO_LIVE,
          baseToken: { address: ADDR_ZERO_LIVE, name: "ZeroLive", symbol: "ZERO" },
          priceUsd: "0.01",
          liquidity: { usd: 0 },
          volume: { h24: 100 },
          priceChange: { h1: 1, h6: 2, h24: 5 },
        },
      ],
    });
    await stubGoplus(page, {});
    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_ZERO_LIVE}"]`);
    await expect(card).toBeVisible({ timeout: 25000 });
    // A provider-reported zero IS an observation: the rug evidence shows.
    await expect(card).toContainText("Micro liquidity");
    await expect(card).not.toContainText("Liquidity unavailable");
  });

  test("8 — a worker-normalized zero is uncertainty: provisional, never a rug reading", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([SNAPSHOT_TOKEN({ address: ADDR_ZERO, symbol: "WZERO", liquidity: 0 })]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, { [ADDR_ZERO.toLowerCase()]: { body: goplusFor(ADDR_ZERO), status: 200 } });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_ZERO}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("provisional — incomplete evidence");
    await expect(card).toContainText("worker-normalized-zero");
    await expect(card).not.toContainText("Micro liquidity");
  });

  test("9 — an incomplete HIGH-scoring candidate stays visible and provisional and is never promoted to an alert", async ({ page }) => {
    const posted = await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          ALERT_TOKEN({ address: ADDR_HIGH_SCORE_GAP, symbol: "HIGHGAP" }),
          // Complete except the AGE — a critical evidence gap while the
          // measured score stays high.
          ALERT_TOKEN({ address: ADDR_UNKNOWN, symbol: "GAPPY", pairCreatedAt: null }),
        ]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_HIGH_SCORE_GAP.toLowerCase()]: { body: goplusFor(ADDR_HIGH_SCORE_GAP), status: 200 },
      [ADDR_UNKNOWN.toLowerCase()]: { body: goplusFor(ADDR_UNKNOWN), status: 200 },
    });

    await scanGems(page);
    const gappy = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(gappy).toBeVisible({ timeout: 20000 });
    await expect(gappy).toContainText("provisional — incomplete evidence");
    // The provisional candidate carries a dataGaps record, and no alert
    // was persisted for it (the actionable tier requires complete
    // risk-critical evidence).
    await expect
      .poll(() => posted.length, { timeout: 15000 })
      .toBeGreaterThan(0); // the COMPLETE twin persists
    const alertAddr = (p) =>
      String(
        (p && p.assessment && p.assessment.identity && p.assessment.identity.tokenAddress) || "",
      ).toLowerCase();
    const alertsForGappy = posted.filter((p) => alertAddr(p) === ADDR_UNKNOWN.toLowerCase());
    expect(alertsForGappy).toEqual([]);
  });
});

// ══════════════════════════════════════════════════════
// 10–12: persistence, survival, isolation
// ══════════════════════════════════════════════════════

test.describe("WP-02C browser acceptance — persistence and isolation", () => {
  test.beforeEach(async ({ page }) => {
    await stubDeployerFail(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          ALERT_TOKEN(),
          ALERT_TOKEN({ address: ADDR_UNKNOWN, symbol: "UNKN", liquidity: null }),
        ]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_OK.toLowerCase()]: { body: goplusFor(ADDR_OK), status: 200 },
      [ADDR_UNKNOWN.toLowerCase()]: { body: goplusFor(ADDR_UNKNOWN), status: 200 },
    });
  });

  test("10 — alert persistence + reuse: complete candidates persist once, cache serves the reuse", async ({ page }) => {
    const posted = await stubAlerts(page);
    await scanGems(page);
    await expect(page.locator(`[data-gem-card="${ADDR_OK}"]`)).toBeVisible({ timeout: 20000 });
    // The complete (score ≥70, evidence-complete) candidate persists an
    // alert whose market observation carries real measurements, never a
    // fabricated zero liquidity.
    await expect.poll(() => posted.length, { timeout: 15000 }).toBeGreaterThan(0);
    const alertAddr = (p) =>
      String(
        (p && p.assessment && p.assessment.identity && p.assessment.identity.tokenAddress) || "",
      ).toLowerCase();
    const healthy = posted.find((p) => alertAddr(p) === ADDR_OK.toLowerCase());
    expect(healthy).toBeTruthy();
    expect(healthy.market.priceUsd).toBeGreaterThan(0);
    // Second scan reuses the shield/score caches — the same candidate is
    // not persisted twice (alert corpus stays honest).
    await page.click("#g-go");
    await expect(page.locator(`[data-gem-card="${ADDR_OK}"]`).first()).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const healthyAgain = posted.filter((p) => alertAddr(p) === ADDR_OK.toLowerCase());
    expect(healthyAgain.length).toBe(1);
  });

  test("11 — unknown values survive cache/serialization/reload as unknown — never revived as measured zeros", async ({ page }) => {
    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("provisional — incomplete evidence");

    // Reload: the recent-gems cache (localStorage, serialized JSON)
    // restores the candidate. The unknown liquidity must still be
    // unknown — provisional marker intact, no fabricated measured zero.
    await page.reload();
    await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
    const reloaded = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(reloaded).toBeVisible({ timeout: 20000 });
    await expect(reloaded).toContainText("provisional — incomplete evidence");
    const liqRow = reloaded.locator(".kv-row", { hasText: "Liquidity / 24h Vol" });
    await expect(liqRow).toContainText("—");
  });

  test("12 — metrics isolation: the second scan's receipt reflects only the second scan", async ({ page }) => {
    await scanGems(page);
    await expect(page.locator(`[data-gem-card="${ADDR_OK}"]`)).toBeVisible({ timeout: 20000 });
    const first = await page.evaluate(() => window.W.gems.lastRunMetrics());
    expect(first).toBeTruthy();
    const firstAnswered = providerCounterTotal({ measured: { counters: first.measured.counters } }, "ok");
    expect(firstAnswered).toBeGreaterThan(0);

    await page.click("#g-go");
    await expect(page.locator(`[data-gem-card="${ADDR_OK}"]`).first()).toBeVisible({ timeout: 20000 });
    const second = await page.evaluate(() => window.W.gems.lastRunMetrics());
    expect(second).toBeTruthy();
    // The receipts are separate runs: the second receipt's identity is
    // its own run, and it does not accumulate the first scan's counters
    // into a shared object.
    const secondAnswered = providerCounterTotal({ measured: { counters: second.measured.counters } }, "ok");
    expect(secondAnswered).toBeGreaterThan(0);
    expect(second.name).toBe(first.name);
    expect(second.startedAt).toBeGreaterThanOrEqual(first.startedAt);
    // Frozen receipts: probed INSIDE the browser — page.evaluate
    // serializes the receipt to a plain (unfrozen) copy.
    const frozen = await page.evaluate(() =>
      Object.isFrozen(window.W.gems.lastRunMetrics().measured.counters),
    );
    expect(frozen).toBe(true);
  });
});

// ══════════════════════════════════════════════════════
// 13–15: F4 closure on the Shield page (real render path)
// ══════════════════════════════════════════════════════

test.describe("WP-02C browser acceptance — F4 Shield normalization", () => {
  test("13 — an unknown tax never renders as 0.0% or claims a safe reading", async ({ page }) => {
    await stubGoplus(page, {
      [ADDR_UNKNOWN.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_UNKNOWN.toLowerCase()]: {
              token_name: "UnknownTax",
              token_symbol: "UNKN",
              buy_tax: null,
              sell_tax: "",
              is_honeypot: "0",
              is_mintable: "0",
              is_proxy: "0",
              holder_count: "500",
            },
          },
        },
        status: 200,
      },
    });
    await shieldScan(page, ADDR_UNKNOWN);
    const body = page.locator("#sh-body");
    await expect(body).toBeVisible({ timeout: 20000 });
    await expect(body).toContainText("UnknownTax", { timeout: 20000 });
    // The unknown taxes render as the em-dash sentinel — never "0.0%".
    await expect(body).not.toContainText("0.0%");
    await expect(body).toContainText("Tax severity unknown");
    // No fabricated risk flag and no fabricated "ideal" conclusion:
    // the risks list shows no tax claim at all.
    await expect(body).not.toContainText("High buy tax");
    await expect(body).not.toContainText("High sell tax");
    // The measured Shield metrics receipt exists (attempt/outcome counters).
    await expect.poll(async () => {
      const m = await page.evaluate(() => {
        const r = window.W.shield.lastRunMetrics();
        return r ? r.measured.counters : null;
      });
      return m && (m["shield:provider:goplus-evm:attempts"] || 0);
    }, { timeout: 15000 }).toBeGreaterThan(0);
  });

  test("14 — unknown holder data never fabricates '0 Holders' or a low concentration", async ({ page }) => {
    await stubGoplus(page, {
      [ADDR_UNKNOWN.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_UNKNOWN.toLowerCase()]: {
              token_name: "NoHolders",
              token_symbol: "NOH",
              buy_tax: "0",
              sell_tax: "0",
              holder_count: null,
              holders: [
                { address: "0x" + "44".repeat(20), percent: "0.40" },
                { address: "0x" + "55".repeat(20), percent: null }, // unknown member
                { address: "0x" + "66".repeat(20), percent: "0.15" },
              ],
            },
          },
        },
        status: 200,
      },
    });
    await shieldScan(page, ADDR_UNKNOWN);
    const body = page.locator("#sh-body");
    await expect(body).toBeVisible({ timeout: 20000 });
    // No fabricated holder count.
    await expect(body).toContainText("— Holders", { timeout: 20000 });
    await expect(body).not.toContainText("0 Holders");
    // The partial top-10 distribution renders the unknown member's
    // share as an explicit "—" cell (never as a 0.00% measured cell):
    // exactly two measured percent cells and one dash cell.
    const unknownRow = body.locator("tr", { hasText: "5555" });
    await expect(unknownRow).toContainText("—");
    const measuredCells = body.locator("td", { hasText: "%" });
    await expect(measuredCells).toHaveCount(2);
  });

  test("15 — a KNOWN high-risk contract keeps its correct high-risk representation", async ({ page }) => {
    await stubGoplus(page, {
      [ADDR_HONEYPOT.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_HONEYPOT.toLowerCase()]: {
              token_name: "RugPull",
              token_symbol: "RUG",
              buy_tax: "0.25", // measured 25% — real high tax
              sell_tax: "0.30",
              is_honeypot: "1",
              is_mintable: "1",
              is_proxy: "0",
              holder_count: "300",
            },
          },
        },
        status: 200,
      },
    });
    await shieldScan(page, ADDR_HONEYPOT);
    const body = page.locator("#sh-body");
    await expect(body).toBeVisible({ timeout: 20000 });
    // The measured risk representations are preserved exactly:
    await expect(body).toContainText("High identified risk indicators", { timeout: 20000 });
    await expect(body).toContainText("Honeypot (cannot sell)");
    await expect(body).toContainText("YES 🚨");
    // Measured high taxes still render and still trigger their flags.
    await expect(body).toContainText("25.0%");
    await expect(body).toContainText("High buy tax (25.0%)");
    await expect(body).toContainText("High sell tax (30.0%)");
    // Score: 50 honeypot + 20 mint + 10 buy + 10 sell + 5 owner = 95
    await expect(body).toContainText("95/100");
  });
});

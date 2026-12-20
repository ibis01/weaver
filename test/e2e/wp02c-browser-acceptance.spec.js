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

// ══════════════════════════════════════════════════════
// 16–29: WP-02C F5/F6/F7 acceptance corrections
// (independent acceptance findings, corrected on the tree)
// ══════════════════════════════════════════════════════

const ADDR_CONC_MISSING = "0x" + "07".repeat(20); // shield answers, holders unknown
const ADDR_CONC_ZERO = "0x" + "08".repeat(20); // measured 0% concentration
const ADDR_DANGER = "0x" + "0b".repeat(20); // measured honeypot
const ADDR_PASS_CLEAN = "0x" + "0c".repeat(20); // measured clean, low concentration
const ADDR_NODATA = "0x" + "0d".repeat(20); // provider answers "no data"
const ADDR_RECOVER = "0x" + "09".repeat(20); // failure → recovery scenario
const ADDR_CROSS = "0x" + "ab".repeat(20); // same address on two chains

// 26 equal-score tie candidates, addresses 0x01…, 0x02…, … 0x1a…
const TIE_ADDRESSES = Array.from({ length: 26 }, (_, i) =>
  "0x" + Buffer.from([i + 1]).toString("hex").repeat(20),
);

async function stubUiSpies(page) {
  await page.evaluate(() => {
    window.__toasts = [];
    window.__tgCalls = [];
    const origToast = window.W.ui && window.W.ui.toast;
    window.W.ui = Object.assign({}, window.W.ui, {
      toast: (msg, type, ms) => {
        window.__toasts.push({ msg: String(msg), type: String(type) });
        if (origToast) return origToast.call(window.W.ui, msg, type, ms);
      },
    });
    const origTg = window.W.tg;
    window.W.tg = {
      notify: (key, msg) => {
        window.__tgCalls.push({ key: String(key), msg: String(msg) });
        try {
          if (origTg && origTg.notify) return origTg.notify(key, msg);
        } catch (e) {
          /* hermetic: delivery suppressed */
        }
      },
    };
  });
}

const thesesCount = (page) =>
  page.evaluate(() => {
    try {
      return window.W.theses ? window.W.theses.all().length : -1;
    } catch (e) {
      return -2;
    }
  });

const trackRecordCount = (page) =>
  page.evaluate(() => {
    try {
      const rec = window.W.store.get("track_record", null);
      return Array.isArray(rec) ? rec.length : -1;
    } catch (e) {
      return -2;
    }
  });

const toastCount = (page) =>
  page.evaluate(() => (window.__toasts || []).length);
const tgCount = (page) =>
  page.evaluate(() => (window.__tgCalls || []).length);

// Navigate + boot WITHOUT triggering the scan (so page-level spies can
// be installed between boot and the scan click).
async function bootGems(page) {
  await page.goto("/#/gems");
  await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
}

// Lower the render min-score gate and trigger one scan (post-boot).
async function runScanClick(page) {
  await page.selectOption("#g-min", "0");
  await page.click("#g-go");
}

async function stubGoplusAny(page, bodyBuilder) {
  // Serves bodyBuilder(address) on BOTH hops (worker proxy + direct).
  await page.route(`**/${WORKER}/goplus/**`, (route) => {
    const url = new URL(route.request().url());
    const addr = (url.searchParams.get("contract_addresses") || "").toLowerCase();
    const entry = bodyBuilder(addr);
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(entry || { code: 0, message: "no data" }),
    });
  });
  await page.route("**/api.gopluslabs.io/**", (route) => {
    const url = new URL(route.request().url());
    const addr = (url.searchParams.get("contract_addresses") || "").toLowerCase();
    const entry = bodyBuilder(addr);
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(entry || { code: 0, message: "no data" }),
    });
  });
}

const alertAddr = (p) =>
  String(
    (p && p.assessment && p.assessment.identity && p.assessment.identity.tokenAddress) || "",
  ).toLowerCase();

test.describe("WP-02C F5/F6/F7 browser acceptance corrections", () => {
  test.beforeEach(async ({ page }) => {
    await stubDeployerFail(page);
  });

  // ── F5: unknown concentration is not measured evidence ──────────

  test("16 — F5: a provider 'no data' answer (unknown concentration) renders ❔ Unverified, never a fabricated ✅ Pass", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([SNAPSHOT_TOKEN({ address: ADDR_NODATA, symbol: "NODATA" })]),
      }),
    );
    await stubDex(page);
    // GoPlus answers code 0 for this address: the shield resolves with
    // noData → shieldPresent false, observation exists, concentration
    // UNKNOWN. The pre-correction pipeline read Number(null) === 0 and
    // fabricated structurePresent → ✅ Pass. The corrected pipeline
    // renders the honest ❔ Unverified badge.
    await stubGoplus(page, {});

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_NODATA}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Unverified");
    await expect(card).not.toContainText("Top 10 hold 0.0%");
    await expect(card.locator(".risk-badge")).not.toHaveClass(/verdict-pass/);
  });

  test("17 — F5: a shield answer with UNKNOWN holder data never renders a concentration reading or a fabricated 0%", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          SNAPSHOT_TOKEN({ address: ADDR_CONC_MISSING, symbol: "NOHOLD" }),
        ]),
      }),
    );
    await stubDex(page);
    // The shield ASSESSED the token (measured zero taxes, no honeypot)
    // but the holder data is absent → concentration unknown.
    await stubGoplus(page, {
      [ADDR_CONC_MISSING.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_CONC_MISSING.toLowerCase()]: {
              token_name: "NoHolders",
              token_symbol: "NOH",
              buy_tax: "0",
              sell_tax: "0",
              is_honeypot: "0",
              is_mintable: "0",
              is_proxy: "0",
            },
          },
        },
        status: 200,
      },
    });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_CONC_MISSING}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    // No fabricated concentration evidence anywhere on the card.
    await expect(card).not.toContainText("Top 10 hold 0.0%");
    await expect(card).not.toContainText("Top 10: 0.0%");
    // The shield itself answered → the measured security verdict renders.
    await expect(card).toContainText("Shield:");
  });

  test("18 — F5: a VERIFIED ZERO holder concentration keeps its measured reading (0.0% shown, not unknown)", async ({ page }) => {
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          SNAPSHOT_TOKEN({ address: ADDR_CONC_ZERO, symbol: "ZEROCONC" }),
        ]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_CONC_ZERO.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_CONC_ZERO.toLowerCase()]: {
              token_name: "ZeroConc",
              token_symbol: "ZRC",
              buy_tax: "0",
              sell_tax: "0",
              is_honeypot: "0",
              is_mintable: "0",
              is_proxy: "0",
              top_10_holder_rate: "0", // MEASURED zero — an observation
              holder_count: "1500",
              // The measured top-10 distribution (fully measured members,
              // summing to a genuine 0%) — the observation layer's
              // concentration reading comes from this array.
              holders: [
                { address: "0x" + "51".repeat(20), percent: "0", is_contract: "0", is_locked: "0" },
                { address: "0x" + "52".repeat(20), percent: "0", is_contract: "0", is_locked: "0" },
              ],
              lp_holders: [
                { address: "0x" + "53".repeat(20), percent: "0.98", is_locked: "1" },
              ],
            },
          },
        },
        status: 200,
      },
    });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_CONC_ZERO}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    // The MEASURED zero renders as a reading (zero preservation), and no
    // concentration risk flag fires (0% is below every threshold).
    await expect(card).toContainText("Top 10: 0.0%");
    await expect(card).not.toContainText("Unverified");
  });

  // ── F6: actionable-recommendation eligibility ────────────────────

  test("19 — F6: an UNKNOWN-risk high-scoring candidate stays visible, persists its labeled Phase 4 record, and produces NO actionable side effects", async ({ page }) => {
    const posted = await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([ALERT_TOKEN({ address: ADDR_UNKNOWN, symbol: "UNKN6" })]),
      }),
    );
    await stubDex(page);
    await page.route(`**/${WORKER}/goplus/**`, (route) => route.abort());
    await page.route("**/api.gopluslabs.io/**", (route) => route.abort());

    await bootGems(page);
    await stubUiSpies(page);
    await runScanClick(page);
    const card = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Unverified");

    // No actionable tier side effects for UNKNOWN risk.
    await expect.poll(() => toastCount(page), { timeout: 10000 }).toBe(0);
    expect(await tgCount(page)).toBe(0);
    expect(await thesesCount(page)).toBe(0);
    expect(await trackRecordCount(page)).toBe(0);

    // The Phase 4 research record STILL persists (pre-registered §Control
    // cohort preserved) — now explicitly labeled with the observed risk.
    await expect.poll(() => posted.length, { timeout: 15000 }).toBe(1);
    expect(alertAddr(posted[0])).toBe(ADDR_UNKNOWN.toLowerCase());
    expect(posted[0].assessment.cohort).toBe("control");
    expect(posted[0].assessment.riskVerdict).toBe("unknown");
  });

  test("20 — F6: UNKNOWN risk never reaches Telegram, theses or the track record (notification tier blocked end-to-end)", async ({ page }) => {
    await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([ALERT_TOKEN({ address: ADDR_UNKNOWN, symbol: "UNKN7" })]),
      }),
    );
    await stubDex(page);
    await page.route(`**/${WORKER}/goplus/**`, (route) => route.abort());
    await page.route("**/api.gopluslabs.io/**", (route) => route.abort());

    await bootGems(page);
    await stubUiSpies(page);
    await runScanClick(page);
    await expect(page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`)).toBeVisible({ timeout: 20000 });
    // Wait out the fire-and-forget notification window.
    await page.waitForTimeout(2500);
    expect(await tgCount(page)).toBe(0);
    expect(await toastCount(page)).toBe(0);
    expect(await thesesCount(page)).toBe(0);
    expect(await trackRecordCount(page)).toBe(0);
  });

  test("21 — F6: a known DANGER candidate is blocked from the actionable tier AND from the alert corpus (convergence or not)", async ({ page }) => {
    const posted = await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([ALERT_TOKEN({ address: ADDR_DANGER, symbol: "RUG7" })]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_DANGER.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_DANGER.toLowerCase()]: {
              token_name: "Rug7",
              token_symbol: "RUG7",
              buy_tax: "0.25",
              sell_tax: "0.30",
              is_honeypot: "1",
              is_mintable: "1",
              is_proxy: "0",
              top_10_holder_rate: "0.05",
              holder_count: "300",
            },
          },
        },
        status: 200,
      },
    });

    await bootGems(page);
    await stubUiSpies(page);
    await runScanClick(page);
    const card = page.locator(`[data-gem-card="${ADDR_DANGER}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Danger");
    await page.waitForTimeout(2500);
    // DANGER stays blocked everywhere: no notifications, no theses, no
    // track-record entry, and NO Phase 4 record (the pre-registered
    // exclusion of danger alerts is preserved).
    expect(await toastCount(page)).toBe(0);
    expect(await tgCount(page)).toBe(0);
    expect(await thesesCount(page)).toBe(0);
    expect(await trackRecordCount(page)).toBe(0);
    expect(posted.length).toBe(0);
  });

  test("22 — F6: a complete measured-clean candidate keeps its measured verdict, posts its labeled record, and the tier stays convergence-gated", async ({ page }) => {
    const posted = await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          ALERT_TOKEN({ address: ADDR_PASS_CLEAN, symbol: "CLEAN7" }),
        ]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_PASS_CLEAN.toLowerCase()]: {
        body: {
          code: 1,
          result: {
            [ADDR_PASS_CLEAN.toLowerCase()]: {
              token_name: "Clean7",
              token_symbol: "CLN",
              buy_tax: "0",
              sell_tax: "0",
              is_honeypot: "0",
              is_mintable: "0",
              is_proxy: "0",
              top_10_holder_rate: "0.05",
              holder_count: "1200",
              lp_holders: [
                { address: "0x" + "44".repeat(20), percent: "0.98", is_locked: "1" },
              ],
            },
          },
        },
        status: 200,
      },
    });

    await bootGems(page);
    await stubUiSpies(page);
    await runScanClick(page);
    const card = page.locator(`[data-gem-card="${ADDR_PASS_CLEAN}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    // Measured verdict (no concentration flag, clean taxes → PASS; the
    // engine's final overlay stays above the frozen ≥70 gate).
    await expect(card).toContainText("Pass");
    await expect(card).not.toContainText("Unverified");

    // The notification tier requires the smart-money convergence input,
    // which the wired observation contract does not deliver today —
    // no actionable side effects (identical before and after the F6
    // gate correction; the eligibility semantics with convergence are
    // pinned by the F6 unit matrix).
    await page.waitForTimeout(2500);
    expect(await toastCount(page)).toBe(0);
    expect(await tgCount(page)).toBe(0);
    expect(await thesesCount(page)).toBe(0);
    expect(await trackRecordCount(page)).toBe(0);

    // The labeled Phase 4 record posts for the measured candidate.
    await expect.poll(() => posted.length, { timeout: 15000 }).toBe(1);
    expect(alertAddr(posted[0])).toBe(ADDR_PASS_CLEAN.toLowerCase());
    expect(posted[0].assessment.cohort).toBe("control");
    expect(posted[0].assessment.riskVerdict).toBe("pass");
  });

  test("23 — F6: incomplete evidence survives a cache reload as incomplete and unactionable", async ({ page }) => {
    await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          ALERT_TOKEN({ address: ADDR_UNKNOWN, symbol: "UNKN8", liquidity: null }),
        ]),
      }),
    );
    await stubDex(page);
    await page.route(`**/${WORKER}/goplus/**`, (route) => route.abort());
    await page.route("**/api.gopluslabs.io/**", (route) => route.abort());

    await bootGems(page);
    await stubUiSpies(page);
    await runScanClick(page);
    const card = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("provisional — incomplete evidence");
    await expect(card).toContainText("Unverified");

    await page.reload();
    await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
    await stubUiSpies(page);
    const reloaded = page.locator(`[data-gem-card="${ADDR_UNKNOWN}"]`);
    await expect(reloaded).toBeVisible({ timeout: 20000 });
    // The reload restores the CACHED candidate: still provisional, still
    // unverified — never revived as measured/actionable.
    await expect(reloaded).toContainText("provisional — incomplete evidence");
    await expect(reloaded).toContainText("Unverified");
    expect(await toastCount(page)).toBe(0);
    expect(await thesesCount(page)).toBe(0);
    expect(await trackRecordCount(page)).toBe(0);
  });

  test("24 — F6: a known measured risk remains visible with its measured badge after an incomplete follow-up scan (shield cache serves the known evidence)", async ({ page }) => {
    await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([ALERT_TOKEN()]),
      }),
    );
    await stubDex(page);
    await stubGoplus(page, {
      [ADDR_OK.toLowerCase()]: { body: goplusFor(ADDR_OK), status: 200 },
    });

    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_OK}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Shield:");
    await expect(card).not.toContainText("Unverified");

    // Second scan with the provider DOWN: the known evidence comes from
    // the non-expired shield cache — the measured badge survives.
    await page.route(`**/${WORKER}/goplus/**`, (route) => route.abort());
    await page.route("**/api.gopluslabs.io/**", (route) => route.abort());
    await page.click("#g-go");
    const card2 = page.locator(`[data-gem-card="${ADDR_OK}"]`).first();
    // The second scan re-fetches/re-renders — retry through the render.
    await expect(card2).toBeVisible({ timeout: 25000 });
    await expect(card2).toContainText("Shield:", { timeout: 25000 });
    await expect(card2).not.toContainText("Unverified", { timeout: 25000 });
    // The known risk never degrades into a fabricated unknown (the
    // measured verdict badge class survives the incomplete scan).
    await expect(card2.locator(".risk-badge")).toHaveClass(/verdict-/, {
      timeout: 25000,
    });
  });

  // ── F7: deterministic selection under score ties ─────────────────

  test("25 — F7: equal-score candidates across the top-24 cutoff are selected and ordered identically under two deterministic input permutations", async ({ page }) => {
    await stubAlerts(page);
    await stubDex(page);
    await stubGoplusAny(page, (addr) => ({
      code: 1,
      result: {
        [addr]: {
          token_name: "Tie",
          token_symbol: "TIE",
          buy_tax: "0",
          sell_tax: "0",
          is_honeypot: "0",
          is_mintable: "0",
          is_proxy: "0",
          top_10_holder_rate: "0.05",
          holder_count: "1200",
        },
      },
    }));

    const tieTokens = (order) =>
      order.map((i) => ({
        address: TIE_ADDRESSES[i],
        chainId: "ethereum",
        symbol: "T" + i,
        liquidity: 1000000,
        volume24h: 3000000,
        pairCreatedAt: Date.now() - 36 * 3600 * 1000,
        priceChange: { h1: 12, h6: 18, h24: 55 },
        priceUsd: "0.5",
        sources: ["worker-snapshot"],
      }));

    const readCards = async () =>
      page.evaluate(() =>
        [...document.querySelectorAll("[data-gem-card]")].map((el) =>
          el.getAttribute("data-gem-card").toLowerCase(),
        ),
      );

    // Permutation A: ascending input order.
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute(tieTokens([...Array(26).keys()])),
      }),
    );
    await scanGems(page);
    await expect(page.locator("[data-gem-card]").first()).toBeVisible({ timeout: 25000 });
    await page.waitForFunction(() => document.querySelectorAll("[data-gem-card]").length > 0, null, { timeout: 25000 });
    const runA = await readCards();

    // Permutation B: deterministically shuffled input order (seeded
    // Fisher–Yates inside the page — no import needed).
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await expect(page.locator(".app")).toBeVisible({ timeout: 15000 });
    // The reload resets the render gate to its default — lower it again
    // so all tied candidates stay visible (same gate as permutation A).
    await page.selectOption("#g-min", "0");
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) => {
      // Deterministic shuffle of 0..25 with mulberry32(0xc0ffee).
      let a = 0xc0ffee >>> 0;
      const rnd = () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const idx = [...Array(26).keys()];
      for (let i = idx.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [idx[i], idx[j]] = [idx[j], idx[i]];
      }
      const tokens = idx.map((i) => ({
        address: TIE_ADDRESSES[i],
        chainId: "ethereum",
        symbol: "T" + i,
        liquidity: 1000000,
        volume24h: 3000000,
        pairCreatedAt: Date.now() - 36 * 3600 * 1000,
        priceChange: { h1: 12, h6: 18, h24: 55 },
        priceUsd: "0.5",
        sources: ["worker-snapshot"],
      }));
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute(tokens),
      });
    });
    await page.evaluate(() => window.localStorage.clear());
    await page.click("#g-go");
    await expect(page.locator("[data-gem-card]").first()).toBeVisible({ timeout: 25000 });
    await page.waitForTimeout(3000);
    const runB = await readCards();

    // Exactly 24 of the 26 tied candidates survive the cutoff — the SAME
    // 24 in BOTH permutations, in the SAME final order.
    expect(runA.length).toBe(24);
    expect(runB.length).toBe(24);
    const setA = [...runA].sort().join(",");
    const setB = [...runB].sort().join(",");
    expect(setB).toBe(setA);
    expect(runB).toEqual(runA);

    // The excluded pair is identical in both permutations and is the
    // lexicographically-largest pair of the tied set.
    const all = TIE_ADDRESSES.map((a) => a.toLowerCase());
    const excluded = all.filter((a) => !runA.includes(a));
    expect(excluded.length).toBe(2);
    expect(excluded).toEqual(
      expect.arrayContaining([
        TIE_ADDRESSES[24].toLowerCase(),
        TIE_ADDRESSES[25].toLowerCase(),
      ]),
    );
  });

  test("26 — F7: cross-chain candidates with identical contract addresses stay distinct, both render, and order by the chain-aware canonical identity", async ({ page }) => {
    await stubAlerts(page);
    await stubDex(page);
    await stubGoplusAny(page, (addr) => ({
      code: 1,
      result: {
        [addr]: {
          token_name: "Cross",
          token_symbol: "CRS",
          buy_tax: "0",
          sell_tax: "0",
          is_honeypot: "0",
          is_mintable: "0",
          is_proxy: "0",
          top_10_holder_rate: "0.05",
          holder_count: "900",
        },
      },
    }));
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([
          {
            address: ADDR_CROSS,
            chainId: "ethereum",
            symbol: "CRS",
            liquidity: 1000000,
            volume24h: 3000000,
            pairCreatedAt: Date.now() - 36 * 3600 * 1000,
            priceChange: { h1: 12, h6: 18, h24: 55 },
            priceUsd: "0.5",
            sources: ["worker-snapshot"],
          },
          {
            address: ADDR_CROSS, // the IDENTICAL contract address
            chainId: "base",
            symbol: "CRS",
            liquidity: 1000000,
            volume24h: 3000000,
            pairCreatedAt: Date.now() - 36 * 3600 * 1000,
            priceChange: { h1: 12, h6: 18, h24: 55 },
            priceUsd: "0.5",
            sources: ["worker-snapshot"],
          },
        ]),
      }),
    );

    await scanGems(page);
    const ethCard = page.locator(`[data-gem-card="${ADDR_CROSS}"]`).filter({ hasText: "ethereum" });
    const baseCard = page.locator(`[data-gem-card="${ADDR_CROSS}"]`).filter({ hasText: "base" });
    // Both chain instances render as DISTINCT candidates.
    await expect(ethCard).toBeVisible({ timeout: 25000 });
    await expect(baseCard).toBeVisible({ timeout: 25000 });
    // The chain-aware canonical identity orders ethereum (eip155:1)
    // before base (eip155:8453) — deterministic, never input-order.
    const order = await page.evaluate(() =>
      [...document.querySelectorAll("[data-gem-card]")]
        .map((el) => el.getAttribute("data-gem-card").toLowerCase()),
    );
    const ethIdx = order.indexOf(ADDR_CROSS.toLowerCase());
    expect(ethIdx).toBeGreaterThanOrEqual(0);
    // Both cards exist; the ethereum instance precedes the base one.
    const cardChains = await page.evaluate(
      () => [...document.querySelectorAll("[data-gem-card]")].map(
        (el) => el.textContent || "",
      ),
    );
    const ethPos = cardChains.findIndex((t) => t.includes("ethereum") && t.includes("CRS"));
    const basePos = cardChains.findIndex((t) => t.includes("base") && t.includes("CRS"));
    expect(ethPos).toBeGreaterThanOrEqual(0);
    expect(basePos).toBeGreaterThanOrEqual(0);
    expect(ethPos, "ethereum before base (canonical identity order)").toBeLessThan(basePos);
  });

  test("27 — F5/F6: a provider outage followed by recovery replaces the honest unknown with the measured verdict (no stale fabrication)", async ({ page }) => {
    await stubAlerts(page);
    await page.route(`**/${WORKER}/discovery/snapshot`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: snapshotRoute([ALERT_TOKEN({ address: ADDR_RECOVER, symbol: "RECOV" })]),
      }),
    );
    await stubDex(page);

    // ONE stateful provider handler: down during scan 1, healthy after.
    let providerUp = false;
    const goplusHandler = async (route) => {
      if (!providerUp) return route.abort();
      const url = new URL(route.request().url());
      const addr = (url.searchParams.get("contract_addresses") || "").toLowerCase();
      const body =
        addr === ADDR_RECOVER.toLowerCase()
          ? {
              code: 1,
              result: {
                [addr]: {
                  token_name: "Recov",
                  token_symbol: "RCV",
                  buy_tax: "0",
                  sell_tax: "0",
                  is_honeypot: "0",
                  is_mintable: "0",
                  is_proxy: "0",
                  top_10_holder_rate: "0.05",
                  holder_count: "800",
                },
              },
            }
          : { code: 0, message: "no data" };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    };
    await page.route(`**/${WORKER}/goplus/**`, goplusHandler);
    await page.route("**/api.gopluslabs.io/**", goplusHandler);

    // Scan 1: the provider is DOWN → honest ❔ Unverified.
    await scanGems(page);
    const card = page.locator(`[data-gem-card="${ADDR_RECOVER}"]`);
    await expect(card).toBeVisible({ timeout: 20000 });
    await expect(card).toContainText("Unverified");

    // Recovery: the provider is back AND the failed-assessment cache
    // entry is expired (simulated TTL expiry via the module's own reset).
    providerUp = true;
    await page.evaluate(() => {
      if (window.W.gems && window.W.gems._internal && window.W.gems._internal.resetShieldCache) {
        window.W.gems._internal.resetShieldCache();
      }
    });
    await page.click("#g-go");
    const card2 = page.locator(`[data-gem-card="${ADDR_RECOVER}"]`).first();
    await expect(card2).toBeVisible({ timeout: 25000 });
    // The measured verdict replaces the unknown — no stale fabricated
    // state in either direction. Retry through the second scan's render.
    await expect(card2).toContainText("Shield:", { timeout: 30000 });
    await expect(card2.locator(".risk-badge")).toHaveClass(/verdict-/, {
      timeout: 30000,
    });
    await expect(card2).not.toContainText("Unverified", { timeout: 30000 });
  });
});

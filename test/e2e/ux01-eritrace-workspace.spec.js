const { test, expect, installHermeticMocks } = require("./fixtures");

const BASE_FIXTURE = {
  global: {
    total_market_cap: { usd: 2180000000000 },
    total_volume: { usd: 78000000000 },
    market_cap_percentage: { btc: 57.4 },
  },
  globalState: { state: "available", label: "Reported" },
  provenance: [
    { symbol: "ETH", status: "SIGNAL", reason: "fixture-signal", ranAt: Date.now() },
    { symbol: "PEPE", status: "REFUSED_ANALYSIS", reason: "insufficient-independent-wallets", ranAt: Date.now() - 60000 },
    { symbol: "ARB", status: "REFUSED_PIPELINE", reason: "pipeline-error", ranAt: Date.now() - 120000 },
  ],
  savedResearch: [
    { asset: "ETH", signals: "Fixture research record", createdAt: "2026-12-25T10:30:00Z" },
    { asset: "PEPE", signals: "Security review", createdAt: "2026-12-24T09:00:00Z" },
  ],
  searchByQuery: {
    eth: [{ id: "ethereum", symbol: "eth", name: "Ethereum" }],
    btc: [{ id: "bitcoin", symbol: "btc", name: "Bitcoin" }],
  },
  coin: {
    id: "uniswap",
    symbol: "uni",
    name: "Uniswap",
    market_cap_rank: 22,
    image: { large: "https://assets.coingecko.com/coins/images/12504/large/uniswap-uni.png" },
    description: { en: "Fixture asset used only by the deterministic browser suite." },
    links: { homepage: [] },
    platforms: { ethereum: "0x1111111111111111111111111111111111111111" },
    market_data: {
      current_price: { usd: 7.85 },
      market_cap: { usd: 4700000000 },
      total_volume: { usd: 190000000 },
      price_change_percentage_24h: 0.4,
      ath: { usd: 44 },
      ath_change_percentage: { usd: -82 },
      circulating_supply: 600000000,
      max_supply: 1000000000,
      atl: { usd: 0.4 },
    },
  },
  markets: [{
    id: "uniswap",
    symbol: "uni",
    name: "Uniswap",
    image: "https://assets.coingecko.com/coins/images/12504/small/uniswap-uni.png",
    current_price: 7.85,
    market_cap: 4700000000,
    total_volume: 190000000,
    price_change_percentage_24h_in_currency: 0.4,
    price_change_percentage_7d_in_currency: 2.2,
    market_cap_rank: 22,
  }],
  chart: [
    [1700000000000, 7.2],
    [1700086400000, 7.85],
  ],
  searchDelayMs: 120,
};

async function installFixture(page, overrides = {}) {
  const fixture = { ...BASE_FIXTURE, ...overrides };
  await page.addInitScript((value) => {
    window.__ERITRACE_UI_FIXTURE__ = value;
    window.addEventListener("DOMContentLoaded", () => {
      if (!window.W || !window.W.api) return;
      const real = window.W.api;
      const f = window.__ERITRACE_UI_FIXTURE__;
      window.W.api = {
        ...real,
        global: async () => ({ data: f.global }),
        coin: async () => f.coin,
        chart: async () => f.chart,
        markets: async () => f.markets || [],
        top: async (limit = 10) => (f.markets || []).slice(0, limit),
      };
    }, { once: true });
  }, fixture);
}

test.describe("UX-01 EriTrace acceptance", () => {
  test("workspace screenshots at all target viewports", async ({ page }) => {
    await installFixture(page);
    for (const vp of [
      { name: "mobile-390x844", width: 390, height: 844 },
      { name: "tablet-768x1024", width: 768, height: 1024 },
      { name: "desktop-1440x900", width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/#/dashboard");
      await expect(page.getByRole("heading", { name: "Follow the evidence." })).toBeVisible();
      await expect(page.getByRole("link", { name: /Discover/ }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: /Investigate/ }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: /Monitor/ }).first()).toBeVisible();
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
      await page.screenshot({ path: "test-results/ux01-after-" + vp.name + ".png", fullPage: true });
    }
  });

  test("before screenshots from exact main bytes", async ({ context }) => {
    const baseline = await context.newPage();
    await installHermeticMocks(baseline);
    for (const vp of [
      { name: "mobile-390x844", width: 390, height: 844 },
      { name: "tablet-768x1024", width: 768, height: 1024 },
      { name: "desktop-1440x900", width: 1440, height: 900 },
    ]) {
      await baseline.setViewportSize({ width: vp.width, height: vp.height });
      await baseline.goto("http://127.0.0.1:8081/#/dashboard", {
        waitUntil: "domcontentloaded",
        timeout: 30000,
      });
      await baseline.waitForSelector("#view .card, #view .dash-hero", { timeout: 20000 });
      await baseline.screenshot({ path: "test-results/ux01-before-main-" + vp.name + ".png", fullPage: true });
    }
    await baseline.close();
  });

  test("Discover → Investigate → Monitor primary journey", async ({ page }) => {
    await installFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/dashboard");

    const openMenu = async () => {
      const hamburger = page.getByRole("button", { name: /Toggle navigation menu/i });
      await hamburger.click();
      await expect(hamburger).toHaveAttribute("aria-expanded", "true");
    };

    await openMenu();
    await page.getByRole("link", { name: /Discover/ }).first().click();
    await expect(page).toHaveURL(/#\/gems/);

    await page.goto("/#/dashboard");
    await openMenu();
    await page.getByRole("link", { name: /Investigate/ }).first().click();
    await expect(page).toHaveURL(/#\/investigate/);

    await page.goto("/#/dashboard");
    await openMenu();
    await page.getByRole("button", { name: "Close menu" }).click();
    await expect(page.getByRole("button", { name: /Toggle navigation menu/i })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#sidebar")).not.toHaveClass(/\bopen\b/);
    await expect(page.locator("#sidebar-backdrop")).toBeHidden();
    const monitorAction = page.locator(".eritrace-action-monitor");
    await expect(monitorAction).toBeVisible();
    await monitorAction.scrollIntoViewIfNeeded();
    await monitorAction.click();
    await expect(page).toHaveURL(/#\/watchlist/);
  });

  test("real production Explorer watch action persists through refresh", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    await page.evaluate(() => W.store.set("watchlist", []));

    await page.goto("/#/coin/uniswap");
    await expect(page.locator("#x-watch")).toBeVisible();
    await expect(page.locator("#x-watch")).toHaveText("☆ Watch");

    await page.locator("#x-watch").click();
    await expect(page.locator("#x-watch")).toHaveText("★ Watching");

    await page.reload();
    await expect(page.locator("#x-watch")).toHaveText("★ Watching");

    await page.goto("/#/watchlist");
    await expect(page.getByText("Uniswap", { exact: true })).toBeVisible();
  });

  test("saved research count and timestamp are explicit", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    await expect(page.getByText("Saved research count")).toBeVisible();
    await expect(page.getByText("2", { exact: true }).first()).toBeVisible();
    await expect(page.locator(".eritrace-panel").filter({ hasText: "Latest saved update" })).toContainText("2026");
  });

  test("unavailable market data is explicit and not rendered as live", async ({ page }) => {
    await installFixture(page, {
      global: null,
      globalState: { state: "unknown", label: "Unavailable" },
    });
    await page.goto("/#/dashboard");
    await expect(page.locator(".eritrace-panel-head").filter({ hasText: "Market overview" })).toContainText("Unavailable");
    await expect(page.getByText(/missing information is shown as unknown/i)).toBeVisible();
  });

  test("stale market data is explicitly labeled", async ({ page }) => {
    await installFixture(page, {
      globalState: { state: "stale", label: "Stale" },
    });
    await page.goto("/#/dashboard");
    await expect(page.locator(".eritrace-panel-head").filter({ hasText: "Market overview" })).toContainText("Stale");
  });

  test("rapid dashboard navigation cannot be overwritten by delayed response", async ({ page }) => {
    await installFixture(page, { globalDelayMs: 500, provenanceDelayMs: 500 });
    await page.goto("/#/dashboard");
    await page.waitForTimeout(50);
    await page.goto("/#/gems");
    await page.waitForTimeout(700);
    expect(await page.locator("#view").innerText()).not.toContain("Follow the evidence.");
  });

  test("rapid search keeps only the newest query result", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    const search = page.getByLabel("Search token or address");
    await search.fill("eth");
    await search.fill("btc");
    await expect(page.locator("#eritrace-search-results")).toBeVisible();
    await expect(page.getByRole("button", { name: /Bitcoin/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Ethereum/ })).toHaveCount(0);
  });

  test("light/dark theme switching uses the production theme/store APIs", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    const button = page.locator("#btn-theme");
    await button.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect.poll(() => page.evaluate(() => W.store.get("settings", {}).theme)).toBe("light");
    await button.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect.poll(() => page.evaluate(() => W.store.get("settings", {}).theme)).toBe("dark");
  });

  test("failure-state evidence remains explicit", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    await expect(page.getByText("Evidence trail")).toBeVisible();
    await expect(page.getByText("Analysis incomplete")).toBeVisible();
    await expect(page.getByText("No signal")).toBeVisible();
  });
});

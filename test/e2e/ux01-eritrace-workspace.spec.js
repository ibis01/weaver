const { test, expect } = require("./fixtures");

const fixture = {
  global: {
    total_market_cap: { usd: 2180000000000 },
    total_volume: { usd: 78000000000 },
    market_cap_percentage: { btc: 57.4 },
  },
  provenance: [
    { symbol: "ETH", status: "SIGNAL", reason: "fixture-signal", ranAt: Date.now(), tokenAddress: "0x1111111111111111111111111111111111111111" },
    { symbol: "PEPE", status: "REFUSED_ANALYSIS", reason: "insufficient-independent-wallets", ranAt: Date.now() - 60000 },
    { symbol: "ARB", status: "REFUSED_PIPELINE", reason: "pipeline-error", ranAt: Date.now() - 120000 },
  ],
  search: [
    { id: "ethereum", symbol: "eth", name: "Ethereum" },
    { id: "bitcoin", symbol: "btc", name: "Bitcoin" },
  ],
};

test.describe("UX-01 EriTrace research workspace", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((data) => {
      window.__ERITRACE_UI_FIXTURE__ = data;
      localStorage.removeItem("watchlist");
      localStorage.setItem("settings", JSON.stringify({ theme: "dark", currency: "usd", refresh: 0 }));
    }, fixture);
  });

  for (const vp of [
    { name: "mobile-390x844", width: 390, height: 844 },
    { name: "tablet-768x1024", width: 768, height: 1024 },
    { name: "desktop-1440x900", width: 1440, height: 900 },
  ]) {
    test("workspace screenshot — " + vp.name, async ({ page }) => {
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
      expect(overflow.scrollWidth, "horizontal overflow at " + vp.name).toBeLessThanOrEqual(overflow.clientWidth + 1);

      await page.screenshot({
        path: "test-results/ux01-after-" + vp.name + ".png",
        fullPage: true,
      });
    });
  }

  test("discover → investigate → monitor journey", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/dashboard");
    await expect(page.getByRole("heading", { name: "Follow the evidence." })).toBeVisible();

    await page.getByRole("link", { name: /Discover/ }).first().click();
    await expect(page).toHaveURL(/#\/gems/);
    await expect(page.locator("#view")).not.toBeEmpty();

    await page.goto("/#/coin/ethereum");
    await expect(page.locator("#view")).not.toBeEmpty();
    const watch = page.locator("#x-watch");
    if (await watch.count()) {
      await watch.click();
      await expect(watch).toContainText(/Watching|Watch/);
    }

    await page.goto("/#/watchlist");
    await expect(page.locator("#view")).not.toBeEmpty();
  });

  test("global token search and keyboard access", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/dashboard");
    const search = page.getByLabel("Search token or address");
    await search.fill("eth");
    await expect(page.locator("#eritrace-search-results")).toBeVisible();
    await expect(page.getByRole("button", { name: /Ethereum/ })).toBeVisible();

    await search.press("Tab");
    await search.press("Enter");

    await page.goto("/#/dashboard");
    await search.focus();
    await page.keyboard.press("Shift+Tab");
    const focusedId = await page.evaluate(() => document.activeElement?.id || "");
    expect(["eritrace-global-search", "btn-theme", "btn-refresh", "currency"]).toContain(focusedId);
  });

  test("fixture failure state is explicit and never rendered as safe", async ({ page }) => {
    await page.goto("/#/dashboard");
    await expect(page.getByText("Evidence trail")).toBeVisible();
    await expect(page.getByText("Analysis incomplete")).toBeVisible();
    await expect(page.getByText("No signal")).toBeVisible();
    await expect(page.getByText("Unknown", { exact: true })).not.toHaveCount(0);
  });

  test("baseline screenshot — published main", async ({ page }) => {
    for (const vp of [
      { name: "mobile-390x844", width: 390, height: 844 },
      { name: "desktop-1440x900", width: 1440, height: 900 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("https://ibis01.github.io/weaver/#/dashboard", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(1500);
      await page.screenshot({
        path: "test-results/ux01-before-main-" + vp.name + ".png",
        fullPage: true,
      });
    }
  });
});

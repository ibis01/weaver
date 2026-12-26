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
  test("workspace screenshots at 320, 390, 768 and 1440 in both themes", async ({ page }) => {
    await installFixture(page);
    const viewports = [
      { name: "mobile-320x844", width: 320, height: 844 },
      { name: "mobile-390x844", width: 390, height: 844 },
      { name: "tablet-768x1024", width: 768, height: 1024 },
      { name: "desktop-1440x900", width: 1440, height: 900 },
    ];

    async function assertGeometry(viewport) {
      await page.evaluate(() => document.fonts.ready);

      const geometry = await page.evaluate(() => {
        const selectors = {
          menu: "#btn-hamburger",
          brand: ".eritrace-topbar-brand",
          title: "#page-title",
          currency: "#currency",
          theme: "#btn-theme",
          refresh: "#btn-refresh",
          search: "#eritrace-global-search",
          metrics: ".eritrace-metric-grid",
          metricOne: ".eritrace-metric-grid > div:nth-child(1)",
          metricTwo: ".eritrace-metric-grid > div:nth-child(2)",
        };

        const rect = (selector) => {
          const el = document.querySelector(selector);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        };

        const rects = Object.fromEntries(
          Object.entries(selectors).map(([key, selector]) => [key, rect(selector)]),
        );

        const boxVisible = (r) =>
          r &&
          r.width > 0 &&
          r.height > 0 &&
          r.left >= -0.5 &&
          r.right <= window.innerWidth + 0.5 &&
          r.top >= -0.5;

        const overlap = (a, b) =>
          a &&
          b &&
          a.left < b.right - 0.5 &&
          a.right > b.left + 0.5 &&
          a.top < b.bottom - 0.5 &&
          a.bottom > b.top + 0.5;

        const firstRow = ["menu", "brand", "title", "currency", "theme", "refresh"]
          .map((key) => rects[key])
          .filter(Boolean);

        const firstRowHasOverlap = firstRow.some((left, i) =>
          firstRow.some((right, j) => i < j && overlap(left, right)),
        );

        const body = document.body.getBoundingClientRect();
        const doc = document.documentElement.getBoundingClientRect();
        return {
          viewportWidth: window.innerWidth,
          bodyWidth: body.width,
          documentWidth: doc.width,
          scrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
          rects,
          firstRowHasOverlap,
        };
      });

      if (geometry.bodyScrollWidth > viewport.width + 0.5) {
        const offenders = await page.evaluate(() =>
          [...document.querySelectorAll("*")]
            .map((el) => {
              const r = el.getBoundingClientRect();
              return {
                tag: el.tagName,
                id: el.id,
                cls: typeof el.className === "string" ? el.className : "",
                left: Math.round(r.left * 100) / 100,
                right: Math.round(r.right * 100) / 100,
                width: Math.round(r.width * 100) / 100,
              };
            })
            .filter((x) => x.width > window.innerWidth + 1 || x.right > window.innerWidth + 1)
            .sort((a, b) => b.right - a.right)
            .slice(0, 12),
        );
        console.log("UX-01 overflow diagnostic:", JSON.stringify(offenders));
      }

      expect(geometry.viewportWidth).toBe(viewport.width);
      expect(geometry.documentWidth).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(geometry.bodyWidth).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(geometry.bodyScrollWidth).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(geometry.firstRowHasOverlap).toBe(false);

      for (const key of ["brand", "currency", "theme", "refresh", "search"]) {
        expect(geometry.rects[key], key + " must exist").not.toBeNull();
        expect(geometry.rects[key].width).toBeGreaterThan(0);
        expect(geometry.rects[key].height).toBeGreaterThan(0);
        expect(geometry.rects[key].left).toBeGreaterThanOrEqual(-0.5);
        expect(geometry.rects[key].right).toBeLessThanOrEqual(viewport.width + 0.5);
      }

      if (viewport.width <= 980) {
        expect(geometry.rects.menu).not.toBeNull();
        expect(geometry.rects.menu.left).toBeGreaterThanOrEqual(-0.5);
        expect(geometry.rects.menu.right).toBeLessThanOrEqual(viewport.width + 0.5);
      }

      const shot = await page.screenshot({
        path: "test-results/ux01-after-" + viewport.name + "-" +
          (await page.locator("html").getAttribute("data-theme")) + ".png",
        fullPage: true,
      });
      expect(shot.readUInt32BE(16)).toBe(viewport.width);
    }

    for (const theme of ["dark", "light"]) {
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/#/dashboard");
        await page.evaluate((value) => {
          document.documentElement.setAttribute("data-theme", value);
          if (window.W?.theme) window.W.theme.current = value;
        }, theme);

        await expect(page.getByRole("heading", { name: "Follow the evidence." })).toBeVisible();
        await page.waitForFunction(() => !document.querySelector("#sidebar")?.classList.contains("open"));
        await page.waitForTimeout(250);
        await expect(page.locator("#sidebar")).not.toHaveClass(/\bopen\b/);
        await expect(page.locator("#sidebar-backdrop")).toBeHidden();
        await expect(page.getByRole("link", { name: /Discover/ }).first()).toBeVisible();
        await expect(page.getByRole("link", { name: /Investigate/ }).first()).toBeVisible();
        await expect(page.getByRole("link", { name: /Monitor/ }).first()).toBeVisible();
        await assertGeometry(viewport);
      }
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

  test("mobile drawer opens, closes, escapes, returns focus, and resets on resize", async ({ page }) => {
    await installFixture(page);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/#/dashboard");
    await page.evaluate(() => document.fonts.ready);

    const hamburger = page.getByRole("button", { name: /Toggle navigation menu/i });
    const sidebar = page.locator("#sidebar");
    const backdrop = page.locator("#sidebar-backdrop");

    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeHidden();
    await hamburger.focus();

    await hamburger.click();
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeVisible();

    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeHidden();
    await expect(hamburger).toBeFocused();

    await hamburger.click();
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await backdrop.click({ position: { x: 315, y: 420 } });
    await page.waitForTimeout(250);
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeHidden();
    await expect(hamburger).toBeFocused();

    await hamburger.click();
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeHidden();

    await page.evaluate(() => {
      document.documentElement.setAttribute("data-theme", "light");
      if (window.W?.theme) window.W.theme.current = "light";
    });
    await page.waitForTimeout(100);
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(backdrop).toBeHidden();

    const currency = page.locator("#currency");
    const geometry = await currency.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        width: r.width,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    });
    expect(geometry.width).toBeGreaterThanOrEqual(50);
    expect(geometry.right).toBeLessThanOrEqual(390.5);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
  });

  test("currency control stays fully visible from 320px through 768px in both themes", async ({ page }) => {
    await installFixture(page);
    for (const theme of ["dark", "light"]) {
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/#/dashboard");
        await page.evaluate((value) => {
          document.documentElement.setAttribute("data-theme", value);
          if (window.W?.theme) window.W.theme.current = value;
        }, theme);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(100);

        const geometry = await page.evaluate(() => {
          const elements = [
            "#btn-hamburger",
            ".eritrace-topbar-brand",
            "#currency",
            "#btn-theme",
            "#btn-refresh",
          ];
          const rects = Object.fromEntries(elements.map((selector) => {
            const r = document.querySelector(selector)?.getBoundingClientRect();
            return [selector, r && { left: r.left, right: r.right, width: r.width, height: r.height }];
          }));
          return {
            viewport: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            bodyScrollWidth: document.body.scrollWidth,
            rects,
          };
        });

        expect(geometry.scrollWidth).toBeLessThanOrEqual(width + 0.5);
        expect(geometry.bodyScrollWidth).toBeLessThanOrEqual(width + 0.5);

        for (const selector of ["#currency", "#btn-theme", "#btn-refresh"]) {
          expect(geometry.rects[selector]).not.toBeNull();
          expect(geometry.rects[selector].width).toBeGreaterThan(0);
          expect(geometry.rects[selector].right).toBeLessThanOrEqual(width + 0.5);
          expect(geometry.rects[selector].left).toBeGreaterThanOrEqual(-0.5);
        }

        if (width <= 860) {
          expect(geometry.rects["#btn-hamburger"]).not.toBeNull();
          expect(geometry.rects["#btn-hamburger"].right).toBeLessThanOrEqual(width + 0.5);
        }
      }
    }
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
    const results = page.locator("#eritrace-search-results");
    await expect(results).toBeVisible();
    await expect(results.getByRole("button", { name: /Bitcoin/ })).toHaveCount(1);
    await expect(results.getByRole("button", { name: /Ethereum/ })).toHaveCount(0);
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

  test("long currency metrics remain readable with full values accessible", async ({ page }) => {
    await installFixture(page, {
      global: {
        total_market_cap: { usd: 9876543210987 },
        total_volume: { usd: 1234567890123 },
        market_cap_percentage: { btc: 57.4 },
      },
    });
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto("/#/dashboard");
    await page.evaluate(() => document.fonts.ready);

    const metrics = page.locator(".eritrace-metric-grid > div strong");
    await expect(metrics.nth(0)).toHaveText("$9.88T");
    await expect(metrics.nth(1)).toHaveText("$1.23T");

    const values = await metrics.evaluateAll((nodes) =>
      nodes.slice(0, 2).map((node) => ({
        text: node.textContent,
        aria: node.getAttribute("aria-label"),
        title: node.getAttribute("title"),
      })),
    );
    expect(values[0].aria).toBe("$9,876,543,210,987.00");
    expect(values[1].aria).toBe("$1,234,567,890,123.00");
    expect(values[0].title).toBe(values[0].aria);
    expect(values[1].title).toBe(values[1].aria);

    const geometry = await page.evaluate(() =>
      [...document.querySelectorAll(".eritrace-metric-grid > div")].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          width: r.width,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        };
      }),
    );
    expect(geometry.every((r) =>
      r.left >= -0.5 &&
      r.right <= 320.5 &&
      r.width > 0 &&
      r.scrollWidth <= r.clientWidth + 1,
    )).toBe(true);
  });

  test("empty and error states remain clean at narrow width in both themes", async ({ page }) => {
    await installFixture(page, {
      global: null,
      globalState: { state: "unknown", label: "Unavailable" },
      provenance: [],
      savedResearch: [],
    });

    for (const theme of ["dark", "light"]) {
      await page.setViewportSize({ width: 320, height: 844 });
      await page.goto("/#/dashboard");
      await page.evaluate((value) => {
        document.documentElement.setAttribute("data-theme", value);
        if (window.W?.theme) window.W.theme.current = value;
        return document.fonts.ready;
      }, theme);
      await expect(page.getByText("Unavailable").first()).toBeVisible();

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(320.5);
      expect(overflow.bodyScrollWidth).toBeLessThanOrEqual(320.5);

      const shot = await page.screenshot({
        path: "test-results/ux01-after-empty-" + theme + ".png",
        fullPage: true,
      });
      expect(shot.readUInt32BE(16)).toBe(320);
    }
  });

  test("failure-state evidence remains explicit", async ({ page }) => {
    await installFixture(page);
    await page.goto("/#/dashboard");
    await expect(page.getByText("Evidence trail")).toBeVisible();
    await expect(page.getByText("Analysis incomplete")).toBeVisible();
    await expect(page.getByText("No signal")).toBeVisible();
  });
});

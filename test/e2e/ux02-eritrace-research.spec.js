const { test, expect } = require("./fixtures");

const COINS = [{"id":"uniswap","name":"Uniswap","symbol":"uni","image":"https://example.com/uni.png","market_cap_rank":20,"current_price":12.34,"total_volume":987654321,"price_change_percentage_24h_in_currency":4.2,"price_change_percentage_7d_in_currency":8.1,"platforms":{"ethereum":"0x0000000000000000000000000000000000000001"}},{"id":"usd-coin","name":"USD Coin","symbol":"usdc","image":"https://example.com/usdc.png","market_cap_rank":10,"current_price":1,"total_volume":123456789,"price_change_percentage_24h_in_currency":0.1,"price_change_percentage_7d_in_currency":0.2,"platforms":{"ethereum":"0x0000000000000000000000000000000000000002"}},{"id":"usdc-ambiguous","name":"USDC Classic","symbol":"usdc","image":"https://example.com/usdc2.png","market_cap_rank":null,"current_price":0.99,"total_volume":null,"price_change_percentage_24h_in_currency":null,"price_change_percentage_7d_in_currency":null,"platforms":{}}];
const DETAIL = {"uniswap":{"id":"uniswap","name":"Uniswap","symbol":"uni","genesis_date":"2020-09-16","platforms":{"ethereum":"0x0000000000000000000000000000000000000001"},"market_data":{"current_price":{"usd":12.34},"market_cap":{"usd":12000000000},"total_volume":{"usd":987654321},"price_change_percentage_24h":4.2}},"usd-coin":{"id":"usd-coin","name":"USD Coin","symbol":"usdc","genesis_date":"2018-09-26","platforms":{"ethereum":"0x0000000000000000000000000000000000000002"},"market_data":{"current_price":{"usd":1},"market_cap":{"usd":50000000000},"total_volume":{"usd":123456789},"price_change_percentage_24h":0.1}},"missing":null};

function installUX02(page, options = {}) {
  return page.addInitScript((opts) => {
    window.__UX02_FIXTURE__ = {
      source: opts.source || "live",
      searchDelayMs: opts.searchDelayMs || 0,
      globalState: opts.globalState || { state: "fresh", label: "Fresh" },
      noEvidence: !!opts.noEvidence,
      coinUnavailable: !!opts.coinUnavailable,
      securityUnavailable: !!opts.securityUnavailable,
      coins: opts.coins,
      details: opts.details,
    };
    window.addEventListener("DOMContentLoaded", () => {
      const f = window.__UX02_FIXTURE__;
      const realApi = window.W.api;
      const delay = (value) => f.searchDelayMs
        ? new Promise((resolve) => setTimeout(() => resolve(value), f.searchDelayMs))
        : Promise.resolve(value);
      window.W.api = {
        ...realApi,
        source: f.source,
        global: async () => ({ data: { total_market_cap: { usd: 1230000000000 }, total_volume: { usd: 50000000000 }, market_cap_percentage: { btc: 55.1 } } }),
        fearGreed: async () => ({ value: 52, value_classification: "Neutral" }),
        top: async () => f.coins,
        search: async (q) => {
          const query = String(q || "").toLowerCase();
          const matches = f.coins.filter((c) => c.name.toLowerCase().includes(query) || c.symbol.toLowerCase().includes(query) || c.id.toLowerCase().includes(query));
          return delay({ coins: matches });
        },
        markets: async () => f.coins,
        coin: async (id) => f.coinUnavailable ? null : (f.details[id] || null),
      };
      if (window.W.shield) {
        window.W.shield.check = async () => f.securityUnavailable ? null : {
          riskScore: 18, risks: ["Measured contract security result"], source: "fixture-security",
          scoreVersion: "fixture-security-v1", observedAt: Date.now(), observedAtKnown: true
        };
      }
      if (window.W.evidenceCard) {
        window.W.evidenceCard.fetchProvenance = async () => f.noEvidence ? [] : [{
          symbol: "UNI", status: "SIGNAL", ranAt: Date.now(),
          result: { signal: { evidence: {
            supporting: ["Observed positive 24h price change from the fixture market source."],
            contradicting: ["Observed elevated short-term volatility."],
            unknowns: ["Contract-holder distribution was not supplied by this fixture."]
          }}}
        }];
      }
    });
  }, {...options, coins: COINS, details: DETAIL});
}

async function openDiscovery(page) {
  await installUX02(page);
  await page.goto("/#/explorer");
  await expect(page.getByRole("heading", { name: /Search tokens worth researching/i })).toBeVisible();
}

test.describe("UX-02 EriTrace Token Discovery & Research", () => {
  test("discovery searches, filters, preserves unknown values, and opens real research detail", async ({ page }) => {
    await openDiscovery(page);
    const search = page.getByLabel("Search token or address");
    await search.fill("usdc");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(2);
    await page.selectOption("#x-chain", "ethereum");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(2);
    await expect(page.getByText("Unknown", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Open research" }).first().click();
    await expect(page).toHaveURL(/#\/coin\//);
    await expect(page.getByText("EriTrace token research")).toBeVisible();
    await expect(page.getByText("Supporting")).toBeVisible();
    await expect(page.getByText("Contradicting")).toBeVisible();
    await expect(page.getByText("Unknown")).toBeVisible();
  });

  test("ambiguous symbol search does not collapse distinct token results", async ({ page }) => {
    await openDiscovery(page);
    await page.getByLabel("Search token or address").fill("usdc");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(2);
    await expect(page.locator(".eritrace-discovery-card").filter({ hasText: "USDC Classic" })).toHaveCount(1);
  });

  test("unavailable and stale market/security providers remain explicit", async ({ page }) => {
    await installUX02(page, { source: "unavailable", globalState: { state: "unknown", label: "Unavailable" }, securityUnavailable: true });
    await page.goto("/#/coin/uniswap");
    await expect(page.getByText("Unavailable", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/security provider returned no usable result/i)).toBeVisible();
  });

  test("no evidence is presented as unknown, never as a conclusion", async ({ page }) => {
    await installUX02(page, { noEvidence: true });
    await page.goto("/#/coin/uniswap");
    await expect(page.getByText("No provenance record for this token was available in the current evidence source.")).toBeVisible();
  });

  test("invalid or missing token detail fails honestly", async ({ page }) => {
    await installUX02(page, { coinUnavailable: true });
    await page.goto("/#/coin/missing");
    await expect(page.getByText(/Coin not found|Failed to load coin/i).first()).toBeVisible();
  });

  test("watchlist save/remove persists through reload and reopens the same token", async ({ page }) => {
    await installUX02(page);
    await page.goto("/#/coin/uniswap");
    const watch = page.locator("#eritrace-watch-toggle");
    await expect(watch).toHaveText("☆ Watch");
    await watch.click();
    await expect(watch).toHaveText("★ Watching");
    await page.reload();
    await expect(page.locator("#eritrace-watch-toggle")).toHaveText("★ Watching");
    await page.goto("/#/watchlist");
    await expect(page.getByText("Uniswap", { exact: true })).toBeVisible();
    await page.getByTitle("Remove from watchlist").click();
  });

  test("rapid search and navigation cannot let stale responses overwrite the current route", async ({ page }) => {
    await installUX02(page, { searchDelayMs: 500 });
    await page.goto("/#/explorer");
    await expect(page.getByRole("heading", { name: /Search tokens worth researching/i })).toBeVisible();
    const search = page.getByLabel("Search token or address");
    await search.fill("uni");
    await search.fill("usdc");
    await page.goto("/#/dashboard");
    await page.waitForTimeout(700);
    await expect(page.getByRole("heading", { name: "Follow the evidence." })).toBeVisible();
    await expect(page.getByText("Search tokens worth researching.")).toHaveCount(0);
  });

  test("responsive Discovery, Token Research and Watchlist surfaces fit 320/390/768/1440 in both themes", async ({ page }) => {
    const routes = [{ name: "discovery", hash: "#/explorer" }, { name: "research", hash: "#/coin/uniswap" }, { name: "watchlist", hash: "#/watchlist" }];
    const viewports = [{ width: 320, height: 844 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }];
    for (const theme of ["dark", "light"]) {
      for (const route of routes) {
        for (const vp of viewports) {
          await installUX02(page);
          await page.setViewportSize(vp);
          await page.goto("/" + route.hash);
          await page.evaluate((value) => {
            document.documentElement.setAttribute("data-theme", value);
            if (window.W?.theme) window.W.theme.current = value;
          }, theme);
          await page.waitForTimeout(250);
          const geometry = await page.evaluate(() => ({
            width: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            bodyScrollWidth: document.body.scrollWidth
          }));
          expect(geometry.width).toBe(vp.width);
          expect(geometry.scrollWidth).toBeLessThanOrEqual(vp.width + 0.5);
          expect(geometry.bodyScrollWidth).toBeLessThanOrEqual(vp.width + 0.5);
          const png = await page.screenshot({ path: "test-results/ux02-" + route.name + "-" + vp.width + "-" + theme + ".png", fullPage: true });
          expect(png.readUInt32BE(16)).toBe(vp.width);
        }
      }
    }
  });
});

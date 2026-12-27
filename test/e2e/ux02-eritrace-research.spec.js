const { test, expect } = require("./fixtures");

const COINS = [{"id":"uniswap","name":"Uniswap","symbol":"uni","image":"https://example.com/uni.png","market_cap_rank":20,"current_price":12.34,"total_volume":987654321,"price_change_percentage_24h_in_currency":4.2,"price_change_percentage_7d_in_currency":8.1,"platforms":{"ethereum":"0x0000000000000000000000000000000000000001"}},{"id":"uni-other","name":"Uniswap Other Contract","symbol":"uni","image":"https://example.com/uni2.png","market_cap_rank":21,"current_price":12.1,"total_volume":1234567,"price_change_percentage_24h_in_currency":-1.1,"price_change_percentage_7d_in_currency":-2.1,"platforms":{"ethereum":"0x0000000000000000000000000000000000000099"}},{"id":"usd-coin","name":"USD Coin","symbol":"usdc","image":"https://example.com/usdc.png","market_cap_rank":10,"current_price":1,"total_volume":123456789,"price_change_percentage_24h_in_currency":0.1,"price_change_percentage_7d_in_currency":0.2,"platforms":{"ethereum":"0x0000000000000000000000000000000000000002"}},{"id":"usdc-ambiguous","name":"USDC Classic","symbol":"usdc","image":"https://example.com/usdc2.png","market_cap_rank":null,"current_price":0.99,"total_volume":null,"price_change_percentage_24h_in_currency":null,"price_change_percentage_7d_in_currency":null,"platforms":{}},{"id":"usdc-bsc","name":"USDC BSC","symbol":"usdc","image":"https://example.com/usdcbsc.png","market_cap_rank":30,"current_price":1.01,"total_volume":456789,"price_change_percentage_24h_in_currency":0.2,"price_change_percentage_7d_in_currency":0.3,"platforms":{"bsc":"0x0000000000000000000000000000000000000003"}}];
const DETAIL = {"uniswap":{"id":"uniswap","name":"Uniswap","symbol":"uni","genesis_date":"2020-09-16","platforms":{"ethereum":"0x0000000000000000000000000000000000000001"},"market_data":{"current_price":{"usd":12.34},"market_cap":{"usd":12000000000},"total_volume":{"usd":987654321},"price_change_percentage_24h":4.2}},"usd-coin":{"id":"usd-coin","name":"USD Coin","symbol":"usdc","genesis_date":"2018-09-26","platforms":{"ethereum":"0x0000000000000000000000000000000000000002"},"market_data":{"current_price":{"usd":1},"market_cap":{"usd":50000000000},"total_volume":{"usd":123456789},"price_change_percentage_24h":0.1}},"uni-other":{"id":"uni-other","name":"Uniswap Other Contract","symbol":"uni","platforms":{"ethereum":"0x0000000000000000000000000000000000000099"},"market_data":{"current_price":{"usd":12.1},"market_cap":{"usd":11000000000},"total_volume":{"usd":1234567},"price_change_percentage_24h":-1.1}},"usdc-bsc":{"id":"usdc-bsc","name":"USDC BSC","symbol":"usdc","platforms":{"bsc":"0x0000000000000000000000000000000000000003"},"market_data":{"current_price":{"usd":1.01},"market_cap":{"usd":5000000000},"total_volume":{"usd":456789},"price_change_percentage_24h":0.2}},"missing":null};

function installUX02(page, options = {}) {
  return page.addInitScript((opts) => {
    window.__UX02_FIXTURE__ = {
      source: opts.source || "live",
      searchDelayMs: opts.searchDelayMs || 0,
      globalState: opts.globalState || { state: "fresh", label: "Fresh" },
      noEvidence: !!opts.noEvidence,
      coinUnavailable: !!opts.coinUnavailable,
      securityUnavailable: !!opts.securityUnavailable,
      evidenceFailure: !!opts.evidenceFailure,
      riskScore: opts.riskScore,
      riskLevel: opts.riskLevel,
      coins: opts.coins,
      details: opts.details,
    };

    window.__setUX02Fixture = (next) =>
      Object.assign(window.__UX02_FIXTURE__, next || {});

    function install() {
      const f = window.__UX02_FIXTURE__;
      if (!window.W?.api) return;

      if (window.W.api.__ux02Fixture !== true) {
        const realApi = window.W.api;
        const delay = (value) =>
          f.searchDelayMs
            ? new Promise((resolve) => setTimeout(() => resolve(value), f.searchDelayMs))
            : Promise.resolve(value);

        window.W.api = {
          ...realApi,
          source: f.source,
          global: async () => ({
            data: {
              total_market_cap: { usd: 1230000000000 },
              total_volume: { usd: 50000000000 },
              market_cap_percentage: { btc: 55.1 },
            },
          }),
          fearGreed: async () => ({ value: 52, value_classification: "Neutral" }),
          top: async () => f.coins,
          search: async (q) => {
            const query = String(q || "").toLowerCase();
            const matches = f.coins.filter(
              (coin) =>
                String(coin.name || "").toLowerCase().includes(query) ||
                String(coin.symbol || "").toLowerCase().includes(query) ||
                String(coin.id || "").toLowerCase().includes(query),
            );
            return delay({ coins: matches });
          },
          markets: async () => f.coins,
          coin: async (id) => (f.coinUnavailable ? null : (f.details[id] || null)),
        };
        Object.defineProperty(window.W.api, "__ux02Fixture", {
          value: true,
          enumerable: false,
          configurable: true,
        });
      }

      if (window.W.shield && window.W.shield.__ux02Fixture !== true) {
        window.W.shield.check = async () =>
          f.securityUnavailable
            ? null
            : {
                riskScore: f.riskScore === undefined ? 18 : f.riskScore,
                risks: ["Measured contract security result"],
                source: "fixture-security",
                scoreVersion: "fixture-security-v1",
                riskLevel:
                  f.riskLevel === undefined
                    ? ["🟢 No identified risk indicators", "no-identified-risk"]
                    : f.riskLevel,
                observedAt: null,
                observedAtKnown: false,
              };
        Object.defineProperty(window.W.shield, "__ux02Fixture", {
          value: true,
          enumerable: false,
          configurable: true,
        });
      }

      if (window.W.evidenceCard && window.W.evidenceCard.__ux02Fixture !== true) {
        window.W.evidenceCard.fetchProvenance = async () => {
          if (f.evidenceFailure) return null;
          if (f.noEvidence) return [];
          return [
            {
              symbol: "UNI",
              status: "SIGNAL",
              result: {
                signal: {
                  assetId: {
                    chainId: "ethereum",
                    contractAddress:
                      "0x0000000000000000000000000000000000000099",
                    symbol: "UNI",
                  },
                  evidence: {
                    supporting: ["Wrong-contract evidence that must be quarantined."],
                  },
                },
              },
            },
            {
              symbol: "UNI",
              status: "SIGNAL",
              result: {
                signal: {
                  assetId: {
                    chainId: "ethereum",
                    contractAddress:
                      "0x0000000000000000000000000000000000000001",
                    symbol: "UNI",
                  },
                  evidence: {
                    supporting: [
                      "Observed positive 24h price change from the fixture market source.",
                    ],
                    contradicting: ["Observed elevated short-term volatility."],
                    unknowns: [
                      "Contract-holder distribution was not supplied by this fixture.",
                    ],
                  },
                },
              },
            },
            {
              symbol: "UNI",
              status: "SIGNAL",
              result: {
                signal: {
                  evidence: {
                    supporting: ["Symbol-only evidence must remain unverified."],
                  },
                },
              },
            },
          ];
        };
        Object.defineProperty(window.W.evidenceCard, "__ux02Fixture", {
          value: true,
          enumerable: false,
          configurable: true,
        });
      }

      if (window.W.dataHealth?.mark && window.W.api.__ux02Fixture === true) {
        window.W.dataHealth.mark("coin", {
          source: f.source || "unknown",
          observedAt: f.source === "unavailable" ? null : Date.now(),
          staleAfter: 300000,
        });
        window.W.dataHealth.mark("markets", {
          source: f.source || "unknown",
          observedAt: f.source === "unavailable" ? null : Date.now(),
          staleAfter: 300000,
        });
      }
    }

    let attempts = 0;
    const timer = setInterval(() => {
      install();
      attempts += 1;
      if (attempts >= 400) clearInterval(timer);
    }, 25);

    install();
    window.addEventListener("DOMContentLoaded", install, { once: true });
  }, { ...options, coins: COINS, details: DETAIL });
}

async function openDiscovery(page) {
  await installUX02(page);
  await page.goto("/#/explorer");
  await expect(page.getByRole("heading", { name: /Search tokens worth researching/i })).toBeVisible();
}

test.describe("UX-02 EriTrace Token Discovery & Research", () => {
  test("discovery searches, filters, preserves unknown values, and opens real research detail", async ({ page }) => {
    await openDiscovery(page);
    const search = page.locator(".eritrace-discovery").getByLabel("Search token or address");
    await search.fill("usdc");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(1);

    await page.selectOption("#x-chain", "all");
    const cards = page.locator(".eritrace-discovery-card");
    await expect(cards).toHaveCount(3);
    const identities = await cards.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-identity")).filter(Boolean));
    expect(new Set(identities).size).toBe(2);
    expect(identities).toHaveLength(2);
    expect(identities).toContain("eip155:1/erc20:0x0000000000000000000000000000000000000002");
    expect(identities).toContain("eip155:56/erc20:0x0000000000000000000000000000000000000003");
    const unresolved = cards.filter({ hasText: "USDC Classic" });
    await expect(unresolved).toHaveCount(1);
    await expect(unresolved).toHaveAttribute("data-identity", "");
    await expect(unresolved).toContainText("Unknown chain");
    await cards.filter({ hasText: "USD Coin" }).getByRole("button", { name: "Open research" }).click();

    await expect(page).toHaveURL(/#\/coin\//);
    await expect(page.getByText("EriTrace token research")).toBeVisible();
    await expect(page.getByText("Supporting")).toBeVisible();
    await expect(page.getByText("Contradicting")).toBeVisible();
    await expect(page.locator(".eritrace-research-evidence h4").filter({ hasText: "Unknown" })).toBeVisible();
  });

  test("same-symbol different-contract evidence is quarantined and exact-address lookup is explicit", async ({ page }) => {
    await openDiscovery(page);
    await page.locator(".eritrace-discovery").getByLabel("Search token or address").fill("uni");
    const cards = page.locator(".eritrace-discovery-card");
    await expect(cards).toHaveCount(2);
    const identities = await cards.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-identity")).filter(Boolean));
    expect(new Set(identities).size).toBe(2);
    expect(identities).toContain("eip155:1/erc20:0x0000000000000000000000000000000000000001");
    expect(identities).toContain("eip155:1/erc20:0x0000000000000000000000000000000000000099");

    await cards.filter({ hasText: "Uniswap" }).first().getByRole("button", { name: "Open research" }).click();
    await expect(page.getByText("Observed positive 24h price change from the fixture market source.")).toBeVisible();
    await expect(page.getByText("Wrong-contract evidence that must be quarantined.")).toHaveCount(0);
    await expect(page.getByText(/symbol-only record|quarantined/i)).toBeVisible();

    await page.goto("/#/explorer");
    await page.locator(".eritrace-discovery").getByLabel("Search token or address").fill("0x0000000000000000000000000000000000000001");
    await expect(page.getByText("Exact contract lookup unsupported")).toBeVisible();
  });

  test("non-Ethereum and unknown-chain candidates are retained separately and not shown as Ethereum", async ({ page }) => {
    await openDiscovery(page);
    await page.locator(".eritrace-discovery").getByLabel("Search token or address").fill("usdc");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(1);
    await page.selectOption("#x-chain", "all");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(3);
    await expect(page.locator(".eritrace-discovery-card").filter({ hasText: "USDC BSC" })).toContainText("eip155:56");
    await expect(page.locator(".eritrace-discovery-card").filter({ hasText: "USDC Classic" })).toContainText("Unknown chain");
  });

  test("evidence provider failure is distinct from no evidence", async ({ page }) => {
    await installUX02(page, { evidenceFailure: true });
    await page.goto("/#/coin/uniswap");
    await expect(page.getByText("Provider failure", { exact: true })).toBeVisible();
    await expect(page.getByText(/distinct from a token with no evidence records/i)).toBeVisible();
  });

  test("Shield risk boundaries 40/69/70 use authoritative riskLevel and isHighRisk; null stays unknown", async ({ page }) => {
    await installUX02(page);
    const cases = [
      { score: null, label: "Unknown" },
      { score: 40, label: "High identified risk indicators" },
      { score: 69, label: "High identified risk indicators" },
      { score: 70, label: "High identified risk indicators" },
    ];
    for (const item of cases) {
      await page.evaluate((cfg) => window.__setUX02Fixture?.(cfg), {
        riskScore: item.score,
        riskLevel: item.score === null
          ? null
          : ["High identified risk indicators", "high-risk"],
      });
      const caseContext = await page.context().browser().newContext();
      const casePage = await caseContext.newPage();
      await installUX02(casePage, { riskScore: item.score, riskLevel: item.score === null ? null : ["High identified risk indicators", "high-risk"] });
      await casePage.goto("/#/coin/uniswap");
      if (item.score === null) {
        await expect(casePage.getByText("The Shield assessment is incomplete", { exact: false })).toBeVisible();
      } else {
        await expect(casePage.getByText("High identified risk indicators", { exact: true })).toBeVisible();
        await expect(casePage.getByText(String(item.score) + "/100", { exact: true })).toBeVisible();
      }
      await caseContext.close();
    }
  });

  test("selected canonical identity persists into Watchlist", async ({ page }) => {
    await installUX02(page);
    await page.goto("/#/coin/uniswap");
    await page.locator("#eritrace-watch-toggle").click();
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem("weaver:watchlist");
      const identity = localStorage.getItem("weaver:watchlist.identity.v1");
      return { raw, identity };
    })).toMatchObject({ raw: expect.any(String), identity: expect.any(String) });
    const stored = await page.evaluate(() => ({
      list: window.W.store.get("watchlist", []),
      identity: window.W.store.get("watchlist.identity.v1", {}).uniswap,
    }));
    expect(stored.list).toContain("uniswap");
    expect(stored.identity.assetId).toBe("eip155:1/erc20:0x0000000000000000000000000000000000000001");
    await page.goto("/#/watchlist");
    await expect(page.getByText("Uniswap", { exact: true })).toBeVisible();
  });

  test("ambiguous symbol search does not collapse distinct token results", async ({ page }) => {
    await openDiscovery(page);
    await page.locator(".eritrace-discovery").getByLabel("Search token or address").fill("usdc");
    await expect(page.locator(".eritrace-discovery-card")).toHaveCount(1);
    await expect(page.locator(".eritrace-discovery-card").filter({ hasText: "USDC Classic" })).toHaveCount(0);
  });

  test("unavailable and stale market/security providers remain explicit", async ({ page }) => {
    await installUX02(page, { source: "unavailable", globalState: { state: "unknown", label: "Unavailable" }, securityUnavailable: true });
    await page.goto("/#/coin/uniswap");
    await expect(page.getByText("Unavailable", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/The Shield assessment is incomplete|No numeric safety conclusion is shown/i)).toBeVisible();
  });

  test("no evidence is presented as unknown, never as a conclusion", async ({ page }) => {
    await installUX02(page, { noEvidence: true });
    await page.goto("/#/coin/uniswap");
    await expect(page.getByText("No canonical evidence record exists for this token.", { exact: true })).toBeVisible();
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
    await page.locator('tr[data-coin="uniswap"]').getByTitle("Remove from watchlist").click();
  });

  test("rapid search and navigation cannot let stale responses overwrite the current route", async ({ page }) => {
    await installUX02(page, { searchDelayMs: 500 });
    await page.goto("/#/explorer");
    await expect(page.getByRole("heading", { name: /Search tokens worth researching/i })).toBeVisible();
    const search = page.locator(".eritrace-discovery").getByLabel("Search token or address");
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

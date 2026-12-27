// UX-03 EriTrace Watchlist — focused browser acceptance.
// Exercises the real production renderer (W.watchlist.render via the
// route registry, W.store persistence, W.ui.coinPicker, W.dataHealth)
// with hermetic wire mocks only. No static mocks of the renderer.
const { test, expect } = require("./fixtures");

const COINS = [
  {
    id: "bitcoin", name: "Bitcoin", symbol: "btc",
    image: "https://example.com/btc-broken.png",
    market_cap_rank: 1, current_price: 65000.12, total_volume: 28000000000,
    price_change_percentage_24h_in_currency: 1.2, price_change_percentage_7d_in_currency: 3.4,
    market_cap: 1280000000000,
  },
  {
    id: "ethereum", name: "Ethereum", symbol: "eth",
    image: "",
    market_cap_rank: 2, current_price: 3200.55, total_volume: 14000000000,
    price_change_percentage_24h_in_currency: -0.8, price_change_percentage_7d_in_currency: 1.1,
    market_cap: 385000000000,
  },
  {
    id: "solana", name: "Solana", symbol: "sol",
    image: "https://example.com/sol-broken.png",
    market_cap_rank: 5, current_price: 145.2, total_volume: 3100000000,
    price_change_percentage_24h_in_currency: 2.9, price_change_percentage_7d_in_currency: -1.7,
    market_cap: 66000000000,
  },
  {
    id: "usd-coin", name: "USD Coin", symbol: "usdc",
    image: "",
    market_cap_rank: 10, current_price: 1, total_volume: null,
    price_change_percentage_24h_in_currency: null, price_change_percentage_7d_in_currency: null,
    market_cap: null,
  },
  {
    id: "uniswap", name: "Uniswap", symbol: "uni",
    image: "", market_cap_rank: 22, current_price: 7.85, total_volume: 190000000,
    price_change_percentage_24h_in_currency: 0.4, price_change_percentage_7d_in_currency: 2.2,
    market_cap: 4700000000,
  },
];

const SEARCH_RESULTS = {
  coins: [
    { id: "uniswap", name: "Uniswap", symbol: "uni", thumb: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", market_cap_rank: 22 },
    { id: "uniswap-pos", name: "Uniswap Position", symbol: "uni", thumb: "", market_cap_rank: null },
  ],
};

function installUX03(page, options = {}) {
  return page.addInitScript((opts) => {
    window.__UX03_FIXTURE__ = {
      source: opts.source || "coinlore",
      coins: opts.coins,
      marketsDelayMs: opts.marketsDelayMs || 0,
      marketsError: !!opts.marketsError,
      staleAgeMs: opts.staleAgeMs || null,
      unknownObservedAt: !!opts.unknownObservedAt,
      search: opts.search || null,
      searchResults: opts.searchResults || null,
    };

    window.__setUX03Fixture = (next) =>
      Object.assign(window.__UX03_FIXTURE__, next || {});

    function install() {
      const f = window.__UX03_FIXTURE__;
      if (!window.W?.api) return;

      if (window.W.api.__ux03Fixture !== true) {
        const realApi = window.W.api;
        window.W.api = {
          ...realApi,
          source: f.source,
          search: async (q) => {
            if (f.search === "fail") throw new Error("Search unavailable");
            const query = String(q || "").toLowerCase();
            const pool = (f.searchResults && f.searchResults.coins) || [];
            return {
              coins: pool.filter(
                (c) =>
                  String(c.name || "").toLowerCase().includes(query) ||
                  String(c.symbol || "").toLowerCase().includes(query) ||
                  String(c.id || "").toLowerCase().includes(query),
              ),
            };
          },
          markets: async () => {
            if (f.marketsDelayMs) {
              await new Promise((r) => setTimeout(r, f.marketsDelayMs));
            }
            if (f.marketsError) {
              throw new Error("Market data temporarily unavailable.");
            }
            return f.coins;
          },
        };
        Object.defineProperty(window.W.api, "__ux03Fixture", {
          value: true, enumerable: false, configurable: true,
        });

        // Mark the provider health once per document (mirroring the real
        // fetch path) so later test-driven marks stay authoritative.
        if (window.W.dataHealth?.mark) {
          const observedAt = f.unknownObservedAt
            ? null
            : f.staleAgeMs
              ? Date.now() - f.staleAgeMs
              : Date.now();
          window.W.dataHealth.mark("markets", {
            source: f.source,
            observedAt,
            staleAfter: 300000,
          });
        }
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
  }, { ...options, coins: COINS, searchResults: SEARCH_RESULTS });
}

async function openWatchlist(page, options) {
  await installUX03(page, options);
  await page.goto("/#/watchlist");
  await expect(page.locator("#eritrace-watchlist-title")).toBeVisible();
}

const IDENTITY_SIDECAR = {
  uniswap: {
    assetId: "eip155:1/erc20:0x0000000000000000000000000000000000000001",
    chainId: "eip155:1",
    assetNamespace: "erc20",
    assetReference: "0x0000000000000000000000000000000000000001",
    kind: "erc20",
  },
};

test.describe("UX-03 EriTrace Watchlist", () => {
  test("renders identity, readable price/change and freshness from the real market resource", async ({ page }) => {
    await openWatchlist(page);
    const rows = page.locator("tr[data-coin]");
    await expect(rows).toHaveCount(3);
    await expect(page.locator('tr[data-coin="bitcoin"]')).toContainText("$65000.12");
    await expect(page.locator('tr[data-coin="bitcoin"]').locator(".watch-price")).toContainText("$65000.12");
    await expect(page.locator('tr[data-coin="bitcoin"]').getByText("+1.20%")).toBeVisible();
    await expect(page.locator('tr[data-coin="ethereum"]').getByText("-0.80%")).toBeVisible();
    await expect(page.locator("#w-status .eritrace-status")).toContainText("Fresh");
    await expect(page.locator("#w-status")).toContainText("via coinlore");
    await expect(page.locator("#w-status")).toContainText("3 with market records");
  });

  test("unknown metric values render as unknown, never as zero", async ({ page }) => {
    await installUX03(page);
    await page.goto("/#/dashboard");
    await page.evaluate(() => window.W.watchlist.add("usd-coin"));
    await page.goto("/#/watchlist");
    await page.locator("#w-filter").fill("usd");
    const row = page.locator('tr[data-coin="usd-coin"]');
    await expect(row).toBeVisible();
    await expect(row.locator('[data-label="Volume (24h)"]')).toHaveText("—");
    await expect(row.locator('[data-label="Market Cap"]')).toHaveText("—");
    await expect(row.locator('[data-label="24h"]')).toHaveText("—");
    await expect(row.locator('[data-label="7d"]')).toHaveText("—");
    // No false precision: 0.00% must not appear for a null change.
    await expect(row).not.toContainText("0.00%");
  });

  test("watched assets without a market record stay visible with an explicit unknown state", async ({ page }) => {
    await installUX03(page);
    await page.goto("/#/dashboard");
    await page.evaluate(() => window.W.watchlist.add("ghost-coin"));
    await page.goto("/#/watchlist");
    const row = page.locator('tr[data-coin="ghost-coin"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText("No market record");
    await expect(row).toContainText("unknown");
    await expect(page.locator("#w-status")).toContainText("4 watched");
    await expect(page.locator("#w-status")).toContainText("3 with market records");
    // Removing it works through the real control.
    await row.getByTitle("Remove from watchlist").click();
    await expect(page.locator('tr[data-coin="ghost-coin"]')).toHaveCount(0);
    const stored = await page.evaluate(() => window.W.store.get("watchlist", []));
    expect(stored).not.toContain("ghost-coin");
  });

  test("canonical identity from the sidecar is shown and never inferred from the ticker", async ({ page }) => {
    await installUX03(page);
    await page.goto("/#/dashboard");
    await page.evaluate((identity) => {
      window.W.watchlist.add("uniswap");
      window.W.watchlist.setIdentity("uniswap", identity);
    }, IDENTITY_SIDECAR.uniswap);
    await page.goto("/#/watchlist");
    const row = page.locator('tr[data-coin="uniswap"]');
    await expect(row).toBeVisible();
    const chip = row.locator(".watch-identity");
    await expect(chip).toContainText("Ethereum");
    await expect(chip).toContainText("ERC20");
    await expect(chip).toHaveAttribute(
      "title",
      "eip155:1/erc20:0x0000000000000000000000000000000000000001",
    );
    // Rows without a sidecar must not display an inferred chain.
    await expect(page.locator('tr[data-coin="bitcoin"] .watch-identity')).toHaveCount(0);
  });

  test("add from the picker, duplicate avoidance, reload persistence and remove through real controls", async ({ page }) => {
    await openWatchlist(page);
    const pickerInput = page.locator(".picker-input");
    await pickerInput.fill("uniswap");
    const item = page.locator(".picker-item", { hasText: "Uniswap" }).first();
    await expect(item).toBeVisible();
    await item.click();
    await expect(page.locator('tr[data-coin="uniswap"]')).toHaveCount(1);

    // Picking the same asset again must not duplicate the row. The
    // existing control shows a chip after a pick; clear it via its own
    // control before searching again.
    await page.locator(".picker-clear").click();
    await expect(pickerInput).toBeVisible();
    await pickerInput.fill("uni");
    await page.locator(".picker-item", { hasText: "Uniswap" }).first().click();
    await expect(page.locator('tr[data-coin="uniswap"]')).toHaveCount(1);
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(4);

    // Reload persistence through the real store.
    await page.reload();
    await expect(page.locator("#eritrace-watchlist-title")).toBeVisible();
    await expect(page.locator('tr[data-coin="uniswap"]')).toHaveCount(1);

    // Remove through the real control.
    await page.locator('tr[data-coin="uniswap"]').getByTitle("Remove from watchlist").click();
    await expect(page.locator('tr[data-coin="uniswap"]')).toHaveCount(0);
    const stored = await page.evaluate(() => window.W.store.get("watchlist", []));
    expect(stored).not.toContain("uniswap");
    const identity = await page.evaluate(() => window.W.store.get("watchlist.identity.v1", {}));
    expect(identity.uniswap).toBeUndefined();
  });

  test("row and primary action navigate to the real research route", async ({ page }) => {
    await openWatchlist(page);
    await page.locator('tr[data-coin="bitcoin"]').getByRole("link", { name: "Open research" }).click();
    await expect(page).toHaveURL(/#\/coin\/bitcoin/);
    await expect(page.getByText("EriTrace token research")).toBeVisible();

    await page.goto("/#/watchlist");
    await page.locator('tr[data-coin="ethereum"]').locator("a.link").first().click();
    await expect(page).toHaveURL(/#\/coin\/ethereum/);
  });

  test("stale provider observations are labeled and fresh is not faked", async ({ page }) => {
    await openWatchlist(page, { staleAgeMs: 3600000 });
    await expect(page.locator("#w-status .eritrace-status")).toContainText("Stale");
    await expect(page.locator("#w-status")).toContainText("1h old");
  });

  test("missing observation timestamps stay unknown, never fresh", async ({ page }) => {
    await openWatchlist(page, { unknownObservedAt: true });
    await expect(page.locator("#w-status .eritrace-status")).toContainText("Unknown");
    await expect(page.locator("#w-status")).toContainText("No provider observation timestamp");
    // The table still renders the records the source actually returned.
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(3);
  });

  test("a blocked market provider produces an explicit unavailable state with retry and saves nothing", async ({ page }) => {
    await installUX03(page, { marketsError: true, source: "unavailable" });
    // The production snapshot fallback (js/api/snapshot.js) serves
    // data/top.json when providers fail. Block it too so the run
    // reaches the honest fully-unavailable state, and clear any
    // localStorage snapshot cache so no fallback data exists.
    await page.route("**/data/top.json*", (route) => route.abort());
    await page.route("**/data/global.json*", (route) => route.abort());
    await page.route("**/data/fng.json*", (route) => route.abort());
    await page.addInitScript(() => {
      window.localStorage.removeItem("weaver:snapshot-top");
      window.localStorage.removeItem("weaver:snapshot-global");
      window.localStorage.removeItem("weaver:snapshot-fng");
    });
    await page.goto("/#/watchlist");
    const panel = page.locator(".watch-unavailable");
    await expect(panel).toContainText("Unavailable");
    await expect(panel).toContainText("availability failure, not an empty watchlist");
    await expect(page.locator("#w-status .eritrace-status")).toContainText("Unavailable");
    await expect(page.locator("#w-body table")).toHaveCount(0);

    // Recovery: the retry control re-runs the same real fetch path.
    await page.evaluate(() => window.__setUX03Fixture({ marketsError: false }));
    await panel.locator("#w-retry").click();
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(3);

    const stored = await page.evaluate(() => window.W.watchlist.list());
    expect(stored).toEqual(["bitcoin", "ethereum", "solana"]);
  });

  test("broken coin images fall back to a neutral identity avatar", async ({ page }) => {
    await openWatchlist(page);
    const bitcoinSlot = page.locator('tr[data-coin="bitcoin"] .watch-avatar-slot');
    await expect(bitcoinSlot.locator("img.token-avatar-img")).toBeHidden();
    await expect(bitcoinSlot.locator(".watch-avatar-fallback")).toContainText("BT");
    // An empty image value renders the neutral avatar directly.
    await expect(page.locator('tr[data-coin="ethereum"] .watch-avatar')).toContainText("ET");
  });

  test("empty watchlist renders an explicit empty state", async ({ page }) => {
    await installUX03(page);
    await page.goto("/#/dashboard");
    await page.evaluate(() => window.W.store.set("watchlist", []));
    await page.goto("/#/watchlist");
    await expect(page.getByText("Watchlist is empty")).toBeVisible();
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(0);
  });

  test("filter narrows the list and a no-match state never removes saved assets", async ({ page }) => {
    await openWatchlist(page);
    await page.locator("#w-filter").fill("eth");
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(1);
    await page.locator("#w-filter").fill("zzz-no-match");
    await expect(page.locator(".watch-nomatch")).toContainText("No watched asset matches");
    await page.locator("#w-clear-filter").click();
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(3);
    const stored = await page.evaluate(() => window.W.watchlist.list());
    expect(stored).toEqual(["bitcoin", "ethereum", "solana"]);
  });

  test("desktop comparison headers sort with aria-sort and unknown values stay last", async ({ page }) => {
    await openWatchlist(page);
    const priceHeader = page.locator('th[data-sort-key="price"]');
    await expect(priceHeader).toHaveAttribute("aria-sort", "none");
    await priceHeader.getByRole("button", { name: "Sort by price" }).click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "descending");
    let ids = await page.locator("#w-body tr[data-coin]").evaluateAll((nodes) =>
      nodes.map((n) => n.dataset.coin),
    );
    expect(ids).toEqual(["bitcoin", "ethereum", "solana"]);

    await priceHeader.getByRole("button", { name: "Sort by price" }).click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "ascending");
    ids = await page.locator("#w-body tr[data-coin]").evaluateAll((nodes) =>
      nodes.map((n) => n.dataset.coin),
    );
    expect(ids).toEqual(["solana", "ethereum", "bitcoin"]);

    // Unknown values must sort last regardless of direction.
    await page.evaluate(() => window.W.watchlist.add("usd-coin"));
    await priceHeader.getByRole("button", { name: "Sort by price" }).click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "descending");
    ids = await page.locator("#w-body tr[data-coin]").evaluateAll((nodes) =>
      nodes.map((n) => n.dataset.coin),
    );
    expect(ids).toEqual(["bitcoin", "ethereum", "solana", "usd-coin"]);
  });

  test("a delayed market response cannot overwrite a newer navigation (race guard)", async ({ page }) => {
    await installUX03(page, { marketsDelayMs: 800 });
    await page.goto("/#/watchlist");
    await expect(page.locator("#eritrace-watchlist-title")).toBeVisible();
    await page.goto("/#/dashboard");
    await page.waitForTimeout(1200);
    await expect(page.getByRole("heading", { name: "Follow the evidence." })).toBeVisible();
    await expect(page.locator("#view .eritrace-watchlist")).toHaveCount(0);
    await expect(page.locator("#view tr[data-coin]")).toHaveCount(0);
  });

  test("a locked vault gates the watchlist behind the existing unlock route", async ({ page }) => {
    await installUX03(page);
    await page.goto("/#/dashboard");
    await page.evaluate(() => {
      window.localStorage.setItem("weaver:vault::__root", JSON.stringify({ v: 1 }));
    });
    await page.goto("/#/watchlist");
    await expect(page).toHaveURL(/#\/unlock/);
    await expect(page.locator("#view .eritrace-watchlist")).toHaveCount(0);
    // While locked the sensitive watchlist read never leaves the vault
    // fallback path: the default sentinel list is returned, nothing else.
    const listed = await page.evaluate(() => window.W.watchlist.list());
    expect(listed).toEqual(["bitcoin", "ethereum", "solana"]);
  });

  test("keyboard interaction reaches filter, sorting and remove controls", async ({ page }) => {
    await openWatchlist(page);
    // Filter via keyboard.
    await page.locator("#w-filter").focus();
    await page.keyboard.type("sol");
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(1);
    await page.locator("#w-filter").focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await expect(page.locator("#w-body tr[data-coin]")).toHaveCount(3);

    // Sort button is keyboard operable and updates aria-sort.
    await page.locator('th[data-sort-key="price"] button').focus();
    await expect(page.locator('th[data-sort-key="price"]')).toHaveAttribute("aria-sort", "none");
    await page.keyboard.press("Enter");
    await expect(page.locator('th[data-sort-key="price"]')).toHaveAttribute("aria-sort", "descending");

    // Remove button reachable and operable by keyboard.
    const removeBtn = page.locator('tr[data-coin="bitcoin"]').getByTitle("Remove from watchlist");
    await removeBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('tr[data-coin="bitcoin"]')).toHaveCount(0);
  });

  test("responsive watchlist cards and table fit 320/390/768/1440 in both themes without page-wide horizontal scroll", async ({ page }) => {
    await installUX03(page);
    const viewports = [
      { name: "320", width: 320, height: 844 },
      { name: "390", width: 390, height: 844 },
      { name: "768", width: 768, height: 1024 },
      { name: "1440", width: 1440, height: 900 },
    ];
    for (const theme of ["dark", "light"]) {
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.goto("/#/watchlist");
        await page.evaluate((value) => {
          document.documentElement.setAttribute("data-theme", value);
          if (window.W?.theme) window.W.theme.current = value;
        }, theme);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator("#eritrace-watchlist-title")).toBeVisible();
        await expect(page.locator("#w-body tr[data-coin]").first()).toBeVisible();
        const geometry = await page.evaluate(() => ({
          width: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          bodyScrollWidth: document.body.scrollWidth,
        }));
        expect(geometry.width).toBe(vp.width);
        expect(geometry.scrollWidth).toBeLessThanOrEqual(vp.width + 0.5);
        expect(geometry.bodyScrollWidth).toBeLessThanOrEqual(vp.width + 0.5);
        // Narrow widths use cards (thead hidden); desktop uses the table.
        const theadVisible = await page.locator("#w-body thead").isVisible();
        if (vp.width <= 860) {
          expect(theadVisible).toBe(false);
        } else {
          expect(theadVisible).toBe(true);
        }
        const png = await page.screenshot({
          path: "test-results/ux03-watchlist-" + vp.name + "-" + theme + ".png",
          fullPage: true,
        });
        expect(png.readUInt32BE(16)).toBe(vp.width);
      }
    }
  });
});

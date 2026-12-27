// Fixture-only watchlist renderer benchmark. Actual product page, fake prices;
// no external calls, real identities, wallet data, or deployed target.
const { test, expect } = require("./fixtures");
const { performance } = require("node:perf_hooks");

test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ baseURL }) => {
  if (process.env.WEAVER_E2E_LIVE || !/^http:\/\/(localhost|127\.0\.0\.1):8080\/?$/.test(baseURL || "")) {
    throw new Error("SC-W01 browser tests refuse live or non-local targets");
  }
});

test("SC-W01 local watchlist renders bounded fake lists and records renderer metrics", async ({ page }, testInfo) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/dashboard");
  await page.waitForFunction(() => window.W?.watchlist && window.W?.store && window.W?.api);
  const metrics = [];
  for (const count of [0, 50, 200]) {
    await page.evaluate((size) => {
      const ids = Array.from({length:size}, (_,i) => "sc-w01-fixture-"+i);
      window.W.store.set("watchlist", ids);
      window.__scW01MarketCalls=0;
      const rows=ids.map((id,i)=>({id,name:"Fixture "+i,symbol:"F"+i,image:"",
        market_cap_rank:i+1,current_price:1.25,market_cap:100, total_volume:50,
        price_change_percentage_24h_in_currency:0,price_change_percentage_7d_in_currency:0}));
      window.W.api={...window.W.api,source:"fixture",markets:async()=>{
        window.__scW01MarketCalls++;
        window.W.dataHealth?.mark("markets",{source:"fixture",observedAt:null,staleAfter:60000});
        return rows;
      }};
      location.hash="#/dashboard";
    }, count);
    await expect(page.locator("#eritrace-watchlist-title")).toHaveCount(0);
    const start=performance.now();
    await page.evaluate(()=>{location.hash="#/watchlist";});
    await expect(page.locator("#eritrace-watchlist-title")).toBeVisible();
    if(count===0) await expect(page.getByText("Watchlist is empty",{exact:true})).toBeVisible();
    else await expect(page.locator("tr[data-coin]")).toHaveCount(count);
    const elapsedMs=performance.now()-start;
    const state=await page.evaluate(()=>({calls:window.__scW01MarketCalls,
      width:window.innerWidth,scrollWidth:document.documentElement.scrollWidth}));
    expect(state.scrollWidth).toBeLessThanOrEqual(state.width+1);
    if(count) await expect(page.locator("#w-status .eritrace-status")).toContainText("Unknown");
    metrics.push({count,elapsedMs:+elapsedMs.toFixed(1),marketCalls:state.calls,
      width:state.width,scrollWidth:state.scrollWidth});
  }
  console.log("SC-W01_UI " + JSON.stringify(metrics));
  await testInfo.attach("sc-w01-watchlist-baseline",{body:JSON.stringify(metrics),contentType:"application/json"});
});

test("SC-W01 locked vault keeps fictional private watchlist out of rendered data", async ({ page }) => {
  await page.goto("/#/dashboard");
  await page.waitForFunction(()=>window.W?.watchlist && window.W?.vault);
  await page.evaluate(()=>{
    localStorage.setItem("weaver:watchlist",JSON.stringify(["sc-w01-private-fixture"]));
    localStorage.setItem("weaver:vault::__root",JSON.stringify({v:1}));
  });
  await page.goto("/#/watchlist");
  await expect(page).toHaveURL(/#\/unlock/);
  await expect(page.locator("#view .eritrace-watchlist")).toHaveCount(0);
  expect(await page.evaluate(()=>window.W.watchlist.list())).not.toContain("sc-w01-private-fixture");
});

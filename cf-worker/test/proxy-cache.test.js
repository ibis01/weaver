// cf-worker/test/proxy-cache.test.js
//
// Gate 0 cache behavior tests. Roadmap acceptance: "Tests confirm TTL,
// coalescing, expiration, and safe failure behavior."
//
// Concurrent GET coalescing is part of the production handler contract; the final test verifies both 200 responses and exactly one upstream fetch.
//
// Known-unknown: these tests run in miniflare, whose Cache API may not
// honor Cache-Control: max-age the same way Cloudflare's production edge
// does. The regression test proves the handler's stale logic works when
// an entry is readable at 120s; it does not prove the production edge
// will keep a Worker-written entry alive that long. Verify against a
// deployed Worker before relying on STALE behavior in production.

import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, afterAll, describe, it, expect } from "vitest";
import { handleRequest } from "../index.js";

// Cloudflare's Workers Vitest integration provides an isolated workerd runtime.
// Use its supported MSW integration to intercept real outbound fetches rather
// than replacing globalThis.fetch. This preserves the production request path
// while allowing each test to count the actual upstream requests it issued.
import { http, HttpResponse } from "msw";
import { setupNetwork } from "@msw/cloudflare";

const network = setupNetwork();

function mockUpstream({ path, method = "GET", status = 200, body = "", headers = {} }) {
  let calls = 0;
  const url = UPSTREAM + path;
  network.use(
    (method === "POST" ? http.post : http.get)(url, () => {
      calls += 1;
      return new HttpResponse(body, { status, headers });
    }),
  );
  return { calls: () => calls };
}

const ALLOWED_ORIGIN = "https://ibis01.github.io";
const UPSTREAM = "https://api.dexscreener.com";
const CACHE_ALIVE_SECONDS = 600; // must exceed the stale ceiling, or the
                                 // cache evicts before the handler can read

function makeCtx() {
  const promises = [];
  return {
    waitUntil: (p) => promises.push(Promise.resolve(p)),
    passThroughOnException: () => {},
    _drain: () => Promise.all(promises),
  };
}

function proxyReq(target, method = "GET") {
  const u = new URL("https://worker.example/proxy");
  u.searchParams.set("url", target);
  return new Request(u.toString(), {
    method,
    headers: { Origin: ALLOWED_ORIGIN },
  });
}

function cacheKeyFor(target) {
  return new Request(target, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
}

async function primeCache(target, body, ageSeconds) {
  const resp = new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // Miniflare's Cache API refuses to store a response without
      // cacheability directives. Set a TTL >= the handler's stale
      // ceiling so the entry survives long enough to be read.
      "Cache-Control": `public, max-age=${CACHE_ALIVE_SECONDS}`,
      "X-Weaver-Cached-At": String(Date.now() - ageSeconds * 1000),
    },
  });
  await caches.default.put(cacheKeyFor(target), resp);
}

beforeAll(async () => {
  network.configure({ onUnhandledFrame: "error", context: { quiet: true } });
  await network.enable();
});

afterEach(() => {
  network.resetHandlers();
});

afterAll(async () => {
  await network.disable();
});

describe("relayAllowedProxy cache behavior", () => {
  it("MISS on cold cache, then HIT on subsequent request within TTL", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xcold";
    const body = JSON.stringify({ token: "cold" });

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xcold",
      status: 200,
      body,
      headers: { "content-type": "application/json" },
    });

    const ctx = makeCtx();
    const r1 = await handleRequest(proxyReq(target), env, ctx);
    await ctx._drain();

    expect(r1.status).toBe(200);
    expect(r1.headers.get("X-Weaver-Cache")).toBe("MISS");
    expect(await r1.text()).toBe(body);

    const r2 = await handleRequest(proxyReq(target), env, makeCtx());
    expect(r2.status).toBe(200);
    expect(r2.headers.get("X-Weaver-Cache")).toBe("HIT");
    expect(await r2.text()).toBe(body);
  });

  it("HIT when cached entry is fresh (< 60s), no upstream call", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xfresh";
    const body = JSON.stringify({ token: "fresh" });
    await primeCache(target, body, 30);

    // No interceptor registered: any upstream fetch would fail hard.
    const r = await handleRequest(proxyReq(target), env, makeCtx());
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Weaver-Cache")).toBe("HIT");
    expect(await r.text()).toBe(body);
  });

  it("REVALIDATED when cached entry is stale (60s to 600s) and upstream OK", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xreval";
    await primeCache(target, JSON.stringify({ token: "old" }), 120);
    const fresh = JSON.stringify({ token: "new" });

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xreval",
      status: 200,
      body: fresh,
      headers: { "content-type": "application/json" },
    });

    const ctx = makeCtx();
    const r = await handleRequest(proxyReq(target), env, ctx);
    await ctx._drain();

    expect(r.status).toBe(200);
    expect(r.headers.get("X-Weaver-Cache")).toBe("REVALIDATED");
    expect(await r.text()).toBe(fresh);
  });

  it("STALE when cached entry is stale and upstream fails (within ceiling)", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xstale";
    const body = JSON.stringify({ token: "stale" });
    await primeCache(target, body, 300);

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xstale",
      status: 500,
      body: "upstream exploded",
    });

    const r = await handleRequest(proxyReq(target), env, makeCtx());
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Weaver-Cache")).toBe("STALE");
    const age = Number(r.headers.get("X-Weaver-Stale-Age"));
    expect(age).toBeGreaterThanOrEqual(299);
    expect(age).toBeLessThanOrEqual(302);
    expect(await r.text()).toBe(body);
  });

  it("propagates upstream error when cache is beyond stale ceiling (> 600s)", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xexpired";
    await primeCache(target, JSON.stringify({ token: "expired" }), 700);

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xexpired",
      status: 503,
      body: "upstream down",
    });

    const r = await handleRequest(proxyReq(target), env, makeCtx());
    expect(r.status).toBe(503);
    expect(r.headers.get("X-Weaver-Cache")).toBe("NONE");
  });

  it("POST requests bypass the cache (no HIT header)", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xpost";
    const body = JSON.stringify({ token: "post" });

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xpost",
      method: "POST",
      status: 200,
      body,
      headers: { "content-type": "application/json" },
    });

    const r = await handleRequest(proxyReq(target, "POST"), env, makeCtx());
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Weaver-Cache")).not.toBe("HIT");
  });

  it("coalesces concurrent identical GETs into a single upstream fetch", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xconc";
    const body = JSON.stringify({ token: "conc" });

    const upstream = mockUpstream({
      path: "/latest/dex/tokens/0xconc",
      status: 200,
      body,
      headers: { "content-type": "application/json" },
    });

    const ctxA = makeCtx();
    const ctxB = makeCtx();
    const [a, b] = await Promise.all([
      handleRequest(proxyReq(target), env, ctxA),
      handleRequest(proxyReq(target), env, ctxB),
    ]);
    await Promise.all([ctxA._drain(), ctxB._drain()]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await a.text()).toBe(body);
    expect(await b.text()).toBe(body);
    expect(upstream.calls()).toBe(1);
  });
});

// Regression: the Worker's own write path must store entries that
// survive past the fresh window, or the STALE branch is unreachable
// in production. Uses fake time to advance past FRESH_SECONDS.
import { vi } from "vitest";

describe("relayAllowedProxy write-path TTL", () => {
  it("Worker-written entries survive past 60s so STALE is reachable", async () => {
    vi.useFakeTimers();
    try {
      const target = UPSTREAM + "/latest/dex/tokens/0xwritepath";
      const body = JSON.stringify({ token: "writepath" });

      // First request: MISS, Worker writes the entry.
      const missUpstream = mockUpstream({
        path: "/latest/dex/tokens/0xwritepath",
        status: 200,
        body,
        headers: { "content-type": "application/json" },
      });

      const ctx1 = makeCtx();
      const r1 = await handleRequest(proxyReq(target), env, ctx1);
      await ctx1._drain();
      expect(r1.headers.get("X-Weaver-Cache")).toBe("MISS");

      // Advance 120s — past fresh, within stale ceiling.
      vi.setSystemTime(Date.now() + 120_000);

      // Second request: upstream 500. If the entry survived, the
      // handler serves STALE. If it was evicted, the handler propagates
      // the 500.
      const staleUpstream = mockUpstream({
        path: "/latest/dex/tokens/0xwritepath",
        status: 500,
        body: "boom",
      });

      const r2 = await handleRequest(proxyReq(target), env, makeCtx());
      expect(r2.status).toBe(200);
      expect(r2.headers.get("X-Weaver-Cache")).toBe("STALE");
    } finally {
      vi.useRealTimers();
    }
  });
});

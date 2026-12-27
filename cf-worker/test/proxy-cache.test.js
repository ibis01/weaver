// cf-worker/test/proxy-cache.test.js
//
// Gate 0 cache behavior tests. Roadmap acceptance: "Tests confirm TTL,
// coalescing, expiration, and safe failure behavior."
//
// Coalescing is not implemented; the last test documents that absence.
//
// Known-unknown: these tests run in miniflare, whose Cache API may not
// honor Cache-Control: max-age the same way Cloudflare's production edge
// does. The regression test proves the handler's stale logic works when
// an entry is readable at 120s; it does not prove the production edge
// will keep a Worker-written entry alive that long. Verify against a
// deployed Worker before relying on STALE behavior in production.

import { env } from "cloudflare:test";
import { afterEach, beforeAll, afterAll, describe, it, expect } from "vitest";
import { handleRequest, fetchWithCoalesce } from "../index.js";

// ---------------------------------------------------------------------------
// Minimal fetchMock replacement.
//
// @cloudflare/vitest-plugin (successor of vitest-pool-workers) removed
// fetchMock from "cloudflare:test". The worker calls the bare global
// fetch(...) at request time and tests run in the same isolate as the
// worker, so a globalThis.fetch override gives us the same interception
// semantics we relied on from undici's MockAgent:
//   - fetchMock.get(origin).intercept({ path, method }).reply(status, body,
//     { headers }).times(n)
//   - unmatched origins/paths fail hard (disableNetConnect)
//   - assertNoPendingInterceptors() fails unless every interceptor was
//     consumed exactly `times` times (this is what proves coalescing)
// ---------------------------------------------------------------------------
const realFetch = globalThis.fetch;
const originRegistry = new Map(); // origin -> Array<interceptor>
let mockActive = false;

async function mockFetch(input, init) {
  const req = new Request(input, init);
  const u = new URL(req.url);
  const interceptors = originRegistry.get(u.origin);
  if (!interceptors) {
    throw new Error(`fetch-mock: net connect disabled (no interceptors for ${u.origin})`);
  }
  const idx = interceptors.findIndex(
    (i) => !i.satisfied && i.path === u.pathname && i.method === req.method,
  );
  if (idx === -1) {
    throw new Error(`fetch-mock: no pending interceptor for ${req.method} ${req.url}`);
  }
  const i = interceptors[idx];
  i.calls += 1;
  if (i.calls >= i.expected) i.satisfied = true;
  return new Response(i.body, { status: i.status, headers: i.headers });
}

const fetchMock = {
  activate() {
    globalThis.fetch = mockFetch;
    mockActive = true;
  },
  disableNetConnect() {
    // unmatched origins throw inside mockFetch
  },
  get(origin) {
    return {
      intercept({ path, method = "GET" }) {
        const i = {
          path,
          method,
          status: 0,
          body: "",
          headers: {},
          expected: 1,
          calls: 0,
          satisfied: false,
        };
        if (!originRegistry.has(origin)) originRegistry.set(origin, []);
        originRegistry.get(origin).push(i);
        return {
          reply(status, body, init = {}) {
            i.status = status;
            i.body = body;
            i.headers = init.headers || {};
            return this;
          },
          times(n) {
            i.expected = n;
            return this;
          },
        };
      },
    };
  },
  assertNoPendingInterceptors() {
    for (const [origin, interceptors] of originRegistry) {
      for (const i of interceptors) {
        if (!i.satisfied) {
          throw new Error(
            `fetch-mock: unsatisfied interceptor ${i.method} ${origin}${i.path} (${i.calls}/${i.expected})`,
          );
        }
      }
    }
  },
};

afterAll(() => {
  if (mockActive) {
    globalThis.fetch = realFetch;
    mockActive = false;
  }
  originRegistry.clear();
});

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

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

afterEach(() => {
  fetchMock.assertNoPendingInterceptors();
  originRegistry.clear();
});

describe("relayAllowedProxy cache behavior", () => {
  it("MISS on cold cache, then HIT on subsequent request within TTL", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xcold";
    const body = JSON.stringify({ token: "cold" });

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xcold", method: "GET" })
      .reply(200, body, { headers: { "content-type": "application/json" } })
      .times(1);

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

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xreval", method: "GET" })
      .reply(200, fresh, { headers: { "content-type": "application/json" } })
      .times(1);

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

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xstale", method: "GET" })
      .reply(500, "upstream exploded")
      .times(1);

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

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xexpired", method: "GET" })
      .reply(503, "upstream down")
      .times(1);

    const r = await handleRequest(proxyReq(target), env, makeCtx());
    expect(r.status).toBe(503);
    expect(r.headers.get("X-Weaver-Cache")).toBe("NONE");
  });

  it("POST requests bypass the cache (no HIT header)", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xpost";
    const body = JSON.stringify({ token: "post" });

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xpost", method: "POST" })
      .reply(200, body, { headers: { "content-type": "application/json" } })
      .times(1);

    const r = await handleRequest(proxyReq(target, "POST"), env, makeCtx());
    expect(r.status).toBe(200);
    expect(r.headers.get("X-Weaver-Cache")).not.toBe("HIT");
  });

  it("coalesces concurrent identical GETs into a single upstream fetch and keeps the real handler at 200", async () => {
    const target = UPSTREAM + "/latest/dex/tokens/0xconc";
    const body = JSON.stringify({ token: "conc" });

    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xconc", method: "GET" })
      .reply(200, body, { headers: { "content-type": "application/json" } })
      .times(1);

    const init = {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "WeaverProxy/1.0" },
      redirect: "manual",
    };
    const [a, b] = await Promise.all([
      fetchWithCoalesce(target, init, "GET"),
      fetchWithCoalesce(target, init, "GET"),
    ]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.text).toBe(body);
    expect(b.text).toBe(body);

    // Verify the external contract independently through the real handler.
    const handlerTarget = UPSTREAM + "/latest/dex/tokens/0xconc-handler";
    const handlerBody = JSON.stringify({ token: "conc-handler" });
    fetchMock
      .get(UPSTREAM)
      .intercept({ path: "/latest/dex/tokens/0xconc-handler", method: "GET" })
      .reply(200, handlerBody, { headers: { "content-type": "application/json" } })
      .times(1);

    const handlerCtx = makeCtx();
    const response = await handleRequest(proxyReq(handlerTarget), env, handlerCtx);
    await handlerCtx._drain();

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(handlerBody);
    // afterEach asserts that the concurrent pair consumed exactly one
    // upstream interceptor, preserving the single-fetch contract.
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
      fetchMock
        .get(UPSTREAM)
        .intercept({ path: "/latest/dex/tokens/0xwritepath", method: "GET" })
        .reply(200, body, { headers: { "content-type": "application/json" } })
        .times(1);

      const ctx1 = makeCtx();
      const r1 = await handleRequest(proxyReq(target), env, ctx1);
      await ctx1._drain();
      expect(r1.headers.get("X-Weaver-Cache")).toBe("MISS");

      // Advance 120s — past fresh, within stale ceiling.
      vi.setSystemTime(Date.now() + 120_000);

      // Second request: upstream 500. If the entry survived, the
      // handler serves STALE. If it was evicted, the handler propagates
      // the 500.
      fetchMock
        .get(UPSTREAM)
        .intercept({ path: "/latest/dex/tokens/0xwritepath", method: "GET" })
        .reply(500, "boom")
        .times(1);

      const r2 = await handleRequest(proxyReq(target), env, makeCtx());
      expect(r2.status).toBe(200);
      expect(r2.headers.get("X-Weaver-Cache")).toBe("STALE");
    } finally {
      vi.useRealTimers();
    }
  });
});

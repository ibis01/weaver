'use strict';

// WP-02 Phase B — resilient provider fetch regression tests.
//
// Contract under test (js/api/provider-fetch.js):
//   - every outcome lands in exactly ONE of four kinds:
//     ok | confirmed-empty | invalid | unavailable;
//   - "provider says no data" (confirmed-empty) is NEVER conflated
//     with "we could not get an answer" (unavailable);
//   - retries are bounded and deterministic (no jitter); Retry-After
//     is honored on 429/503 and deterministically capped;
//   - the per-origin in-flight cap is enforced;
//   - an open circuit breaker fails fast with ZERO network attempts;
//   - run metrics record what actually happened.

const { expect } = require("chai");
const providerFetch = require("../../js/api/provider-fetch.js");
const runMetrics = require("../../js/intelligence/run-metrics.js");

const OK_HEADERS = { get: () => null };

function okResponse(body) {
  return {
    status: 200,
    headers: OK_HEADERS,
    json: async () => body,
  };
}

function statusResponse(status, headers) {
  return { status, headers: headers || OK_HEADERS, json: async () => ({}) };
}

// Instant deterministic delay — records the requested delay.
function makeDelayFn(record) {
  return async (ms) => {
    if (record) record.push(ms);
  };
}

describe("WP-02 Phase B — provider-fetch outcome classification", () => {
  beforeEach(() => {
    providerFetch._resetTotalsForTests();
  });

  it("a healthy 2xx JSON payload classifies ok with one attempt", async () => {
    const body = { pairs: [{ a: 1 }] };
    let calls = 0;
    const res = await providerFetch.fetchJson("https://api.example.com/x", {
      attempts: 2,
      fetchFn: async () => {
        calls++;
        return okResponse(body);
      },
      delayFn: makeDelayFn(),
    });
    expect(res.ok).to.equal(true);
    expect(res.kind).to.equal("ok");
    expect(res.attempts).to.equal(1);
    expect(res.value).to.deep.equal(body);
    expect(res.delaysMs).to.deep.equal([]);
    expect(calls).to.equal(1);
  });

  it("an explicit provider empty result is CONFIRMED-EMPTY data, not an error", async () => {
    const res = await providerFetch.fetchJson("https://api.example.com/empty", {
      attempts: 2,
      isEmpty: (b) => Array.isArray(b) && b.length === 0,
      fetchFn: async () => okResponse([]),
      delayFn: makeDelayFn(),
    });
    expect(res.ok).to.equal(true);
    expect(res.kind).to.equal("confirmed-empty");
    expect(res.value).to.deep.equal([]);
  });

  it("without an isEmpty predicate an empty array is ordinary ok data", async () => {
    const res = await providerFetch.fetchJson("https://api.example.com/empty", {
      attempts: 1,
      fetchFn: async () => okResponse([]),
      delayFn: makeDelayFn(),
    });
    expect(res.ok).to.equal(true);
    expect(res.kind).to.equal("ok");
  });

  it("a 2xx body that is not JSON classifies invalid (no retry)", async () => {
    let calls = 0;
    const res = await providerFetch.fetchJson("https://api.example.com/bad", {
      attempts: 3,
      fetchFn: async () => {
        calls++;
        return {
          status: 200,
          headers: OK_HEADERS,
          json: async () => {
            throw new Error("Unexpected token < in JSON");
          },
        };
      },
      delayFn: makeDelayFn(),
    });
    expect(calls).to.equal(1, "malformed JSON is deterministic — no retry");
    expect(res.ok).to.equal(false);
    expect(res.kind).to.equal("invalid");
    expect(res.errors.join(" ")).to.include("json:");
  });

  it("a body failing its declared schema classifies invalid (no retry)", async () => {
    // Use the real schema authority.
    require("../../js/api/schemas.js");
    let calls = 0;
    const res = await providerFetch.fetchJson("https://api.gopluslabs.io/x", {
      attempts: 3,
      schema: "goplus",
      fetchFn: async () => {
        calls++;
        return okResponse({ code: 0, message: "no data" });
      },
      delayFn: makeDelayFn(),
    });
    expect(calls).to.equal(1, "schema-invalid bodies are deterministic — no retry");
    expect(res.kind).to.equal("invalid");
    expect(res.errors.join(" ")).to.include("schema:");
  });

  it("a permanent 4xx classifies invalid immediately (no retry, no backoff)", async () => {
    let calls = 0;
    const res = await providerFetch.fetchJson("https://api.example.com/404", {
      attempts: 3,
      fetchFn: async () => {
        calls++;
        return statusResponse(404);
      },
      delayFn: makeDelayFn(),
    });
    expect(calls).to.equal(1);
    expect(res.kind).to.equal("invalid");
    expect(res.lastStatus).to.equal(404);
    expect(res.delaysMs).to.deep.equal([]);
  });

  it("a network failure exhausts the bounded budget then classifies unavailable", async () => {
    let calls = 0;
    const delays = [];
    const res = await providerFetch.fetchJson("https://api.example.com/down", {
      attempts: 3,
      backoffBaseMs: 250,
      fetchFn: async () => {
        calls++;
        throw new Error("boom");
      },
      delayFn: makeDelayFn(delays),
    });
    expect(calls).to.equal(3);
    expect(res.ok).to.equal(false);
    expect(res.kind).to.equal("unavailable");
    expect(res.errors.join(" ")).to.include("network:boom");
    // Deterministic exponential backoff: 250, 500 — no jitter.
    expect(delays).to.deep.equal([250, 500]);
    expect(res.delaysMs).to.deep.equal([250, 500]);
  });

  it("an attempt timeout classifies unavailable (timeout error class)", async () => {
    const res = await providerFetch.fetchJson("https://api.example.com/hang", {
      attempts: 1,
      timeoutMs: 40,
      fetchFn: (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const e = new Error("The operation was aborted");
            e.name = "AbortError";
            reject(e);
          });
        }),
      delayFn: makeDelayFn(),
    });
    expect(res.kind).to.equal("unavailable");
    expect(res.errors.join(" ")).to.include("timeout:");
  });

  it("HTTP 429 with Retry-After is honored (deterministic) then recovers", async () => {
    let calls = 0;
    const delays = [];
    const run = runMetrics.createRun("rate-limit");
    const res = await providerFetch.fetchJson("https://api.example.com/rl", {
      attempts: 3,
      run,
      fetchFn: async () => {
        calls++;
        if (calls === 1) {
          return statusResponse(429, { get: (h) => (h === "retry-after" ? "1" : null) });
        }
        return okResponse({ fine: true });
      },
      delayFn: makeDelayFn(delays),
    });
    expect(calls).to.equal(2);
    expect(res.ok).to.equal(true);
    expect(res.kind).to.equal("ok");
    expect(res.attempts).to.equal(2);
    expect(delays).to.deep.equal([1000]);
    expect(res.retryAfterMs).to.equal(1000);
    const snap = run.snapshot();
    expect(snap.measured.counters["provider-fetch:rate-limited"]).to.equal(1);
    expect(snap.measured.counters["provider-fetch:retry-after-honored"]).to.equal(1);
    expect(snap.measured.counters["provider-fetch:outcome:ok"]).to.equal(1);
  });

  it("HTTP 429 without Retry-After falls back to deterministic backoff; exhaustion is unavailable", async () => {
    let calls = 0;
    const delays = [];
    const res = await providerFetch.fetchJson("https://api.example.com/rl2", {
      attempts: 2,
      backoffBaseMs: 250,
      fetchFn: async () => {
        calls++;
        return statusResponse(429);
      },
      delayFn: makeDelayFn(delays),
    });
    expect(calls).to.equal(2);
    expect(res.kind).to.equal("unavailable");
    expect(delays).to.deep.equal([250]);
    expect(res.errors.join(" ")).to.include("HTTP 429");
  });

  it("HTTP 503 honors Retry-After and is retryable", async () => {
    let calls = 0;
    const delays = [];
    const res = await providerFetch.fetchJson("https://api.example.com/503", {
      attempts: 2,
      fetchFn: async () => {
        calls++;
        if (calls === 1) {
          return statusResponse(503, { get: (h) => (h === "retry-after" ? "2" : null) });
        }
        return okResponse({ recovered: true });
      },
      delayFn: makeDelayFn(delays),
    });
    expect(res.ok).to.equal(true);
    expect(delays).to.deep.equal([2000]);
  });

  it("5xx errors retry with deterministic backoff, then classify unavailable", async () => {
    let calls = 0;
    const delays = [];
    const res = await providerFetch.fetchJson("https://api.example.com/500", {
      attempts: 2,
      backoffBaseMs: 250,
      fetchFn: async () => {
        calls++;
        return statusResponse(500);
      },
      delayFn: makeDelayFn(delays),
    });
    expect(calls).to.equal(2);
    expect(res.kind).to.equal("unavailable");
    expect(res.delaysMs).to.deep.equal([250]);
  });

  it("an open circuit breaker fails fast with ZERO network attempts", async () => {
    const realGuard = global.W.requestGuard;
    let calls = 0;
    // Prime the guard so the circuit is open for this key.
    global.W.requestGuard = {
      before: () => {
        throw new Error("Circuit open for api.example.com; retry after cooldown");
      },
      success: () => {},
      failure: () => {},
    };
    try {
      const res = await providerFetch.fetchJson("https://api.example.com/x", {
        attempts: 2,
        useGuard: true,
        fetchFn: async () => {
          calls++;
          return okResponse({});
        },
        delayFn: makeDelayFn(),
      });
      expect(calls).to.equal(0, "open circuit must not touch the network");
      expect(res.kind).to.equal("unavailable");
      expect(res.attempts).to.equal(0);
      expect(res.errors.join(" ")).to.include("circuit:");
    } finally {
      global.W.requestGuard = realGuard;
    }
  });

  it("the per-origin in-flight cap is enforced (high water never exceeds the cap)", async () => {
    const cap = 2;
    let current = 0;
    let peak = 0;
    const deferred = [];
    const fetchFn = () =>
      new Promise((resolve) => {
        current++;
        peak = Math.max(peak, current);
        deferred.push(() => {
          current--;
          resolve(okResponse({ done: true }));
        });
      });
    const urls = [1, 2, 3, 4, 5].map((n) => "https://cap.example.com/p/" + n);
    const pending = urls.map((u) =>
      providerFetch.fetchJson(u, {
        attempts: 1,
        maxInFlightPerOrigin: cap,
        fetchFn,
        delayFn: makeDelayFn(),
      }),
    );
    // Let the microtask queue drain: 2 in flight, 3 queued.
    await new Promise((r) => setTimeout(r, 20));
    expect(peak).to.equal(cap);
    const snap = providerFetch.inFlightSnapshot("https://cap.example.com");
    expect(snap.inFlight).to.equal(cap);
    expect(snap.highWater).to.equal(cap);
    // Release the first two; the queued requests then start — still
    // within the cap.
    deferred.shift()();
    deferred.shift()();
    await new Promise((r) => setTimeout(r, 20));
    expect(peak).to.equal(cap, "queued requests must not exceed the cap");
    // Release remaining slots as they become available: each release
    // hands the slot to the next queued request asynchronously, so the
    // deferred queue must be drained iteratively, not synchronously.
    for (let i = 0; i < 20 && deferred.length; i++) {
      deferred.shift()();
      await new Promise((r) => setTimeout(r, 10));
    }
    const results = await Promise.all(pending);
    expect(providerFetch.inFlightSnapshot("https://cap.example.com").inFlight).to.equal(0);
    for (const r of results) {
      expect(r.kind).to.equal("ok");
    }
  });

  it("a missing URL classifies invalid without any fetch", async () => {
    let calls = 0;
    const res = await providerFetch.fetchJson("", {
      fetchFn: async () => {
        calls++;
        return okResponse({});
      },
    });
    expect(calls).to.equal(0);
    expect(res.kind).to.equal("invalid");
    expect(res.errors.join(" ")).to.include("url:required");
  });

  it("module totals record only what happened (measured, no fabrication)", async () => {
    await providerFetch.fetchJson("https://totals.example.com/a", {
      attempts: 1,
      fetchFn: async () => okResponse({}),
      delayFn: makeDelayFn(),
    });
    await providerFetch.fetchJson("https://totals.example.com/b", {
      attempts: 1,
      fetchFn: async () => statusResponse(404),
      delayFn: makeDelayFn(),
    });
    const totals = providerFetch._totalsSnapshot();
    expect(totals["outcomes:ok"]).to.equal(1);
    expect(totals["outcomes:invalid"]).to.equal(1);
    expect(totals.answers).to.equal(1);
    expect(totals.failures).to.equal(1);
    expect(totals["outcomes:unavailable"]).to.equal(undefined);
  });
});

describe("WP-02 Phase B — deterministic delay primitives", () => {
  it("retryDelayMs is pure exponential backoff with a cap and NO jitter", () => {
    const { retryDelayMs } = providerFetch;
    expect(retryDelayMs(1, 250, 4000)).to.equal(250);
    expect(retryDelayMs(2, 250, 4000)).to.equal(500);
    expect(retryDelayMs(3, 250, 4000)).to.equal(1000);
    expect(retryDelayMs(5, 250, 4000)).to.equal(4000);
    expect(retryDelayMs(9, 250, 4000)).to.equal(4000);
    // Same inputs → same outputs (determinism).
    expect(retryDelayMs(2, 250, 4000)).to.equal(retryDelayMs(2, 250, 4000));
  });

  it("parseRetryAfterMs accepts delta-seconds and HTTP-dates, capped deterministically", () => {
    const { parseRetryAfterMs } = providerFetch;
    const now = 1700000000000;
    expect(parseRetryAfterMs("2", now, 30000)).to.equal(2000);
    expect(parseRetryAfterMs("120", now, 30000)).to.equal(30000, "hostile headers are capped");
    expect(parseRetryAfterMs(new Date(now + 5000).toUTCString(), now, 30000)).to.equal(5000);
    expect(parseRetryAfterMs(new Date(now - 5000).toUTCString(), now, 30000)).to.equal(0);
    expect(parseRetryAfterMs("garbage", now, 30000)).to.equal(null);
    expect(parseRetryAfterMs("", now, 30000)).to.equal(null);
    expect(parseRetryAfterMs(null, now, 30000)).to.equal(null);
  });

  it("exposes the weaver-provider-fetch-v1 contract version and 4 outcome kinds", () => {
    expect(providerFetch.VERSION).to.equal("weaver-provider-fetch-v1");
    expect(providerFetch.KINDS).to.deep.equal({
      OK: "ok",
      CONFIRMED_EMPTY: "confirmed-empty",
      INVALID: "invalid",
      UNAVAILABLE: "unavailable",
    });
  });
});

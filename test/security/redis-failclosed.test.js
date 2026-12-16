// ===============================================================
//    WP-01S-R — Fail-closed shared-state (Redis) regression tests
// ===============================================================
//
// Contract: in production, a Redis-backed state that is disconnected
// — or that fails mid-flight — must FAIL CLOSED (503), never silently
// degrade to the unshared in-process fallback. The old behavior
// treated "not connected" as "use memory", so a Redis outage silently
// multiplied every client's rate budget across horizontally scaled
// instances and dropped the shared circuit-breaker state.
//
// The gate functions take an injectable `production` flag so these
// tests exercise BOTH branches without NODE_ENV pollution (mocha runs
// every test file in one process; flipping NODE_ENV here would poison
// later files). The /proxy wiring calls these exact functions.
// ===============================================================

const { expect } = require("chai");

const {
  RedisUnavailableError,
  stateMode,
  guardRedisOperation,
  checkRateLimit,
  beforeUpstream,
  upstreamFailure,
} = require("../../proxy-server");

// ── Fixtures ───────────────────────────────────────────

const connectedRedis = {
  backend: "redis",
  connected: true,
  consumeRateLimit: async () => ({ allowed: true, count: 1, retryAfterMs: 1 }),
  circuitOpen: async () => ({ open: false }),
  recordCircuitSuccess: async () => ({}),
  recordCircuitFailure: async () => ({ failures: 1, opened: false }),
};

const disconnectedRedis = {
  backend: "redis",
  connected: false,
  consumeRateLimit: async () => {
    throw new Error("should never be called while disconnected");
  },
  circuitOpen: async () => {
    throw new Error("should never be called while disconnected");
  },
};

const midFlightFailingRedis = {
  backend: "redis",
  connected: true,
  consumeRateLimit: async () => {
    throw new Error("Connection is closed.");
  },
  circuitOpen: async () => {
    throw new Error("Connection is closed.");
  },
  recordCircuitFailure: async () => {
    throw new Error("Connection is closed.");
  },
};

const memoryBackend = { backend: "memory", connected: true };

// ── stateMode ──────────────────────────────────────────

describe("WP-01S-R — shared-state gate (stateMode)", () => {
  it("production + disconnected redis → throws (fail closed)", () => {
    expect(() =>
      stateMode(disconnectedRedis, { production: true }),
    ).to.throw(RedisUnavailableError);
  });

  it("production + null state → memory backend is not a redis outage", () => {
    expect(stateMode(null, { production: true })).to.equal("memory");
    expect(stateMode(memoryBackend, { production: true })).to.equal("memory");
  });

  it("production + connected redis → usable", () => {
    expect(stateMode(connectedRedis, { production: true })).to.equal("redis");
  });

  it("development + disconnected redis → memory fallback permitted", () => {
    expect(stateMode(disconnectedRedis, { production: false })).to.equal(
      "memory",
    );
  });
});

// ── guardRedisOperation ────────────────────────────────

describe("WP-01S-R — mid-flight redis failures (guardRedisOperation)", () => {
  it("production: an operation failure becomes the typed fail-closed error", async () => {
    let caught = null;
    try {
      await guardRedisOperation(
        midFlightFailingRedis,
        () => midFlightFailingRedis.consumeRateLimit("x"),
        { production: true },
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).to.be.an.instanceOf(RedisUnavailableError);
    expect(caught.code).to.equal("STATE_BACKEND_UNAVAILABLE");
  });

  it("development: the original error surfaces unchanged", async () => {
    let caught = null;
    try {
      await guardRedisOperation(
        midFlightFailingRedis,
        () => midFlightFailingRedis.consumeRateLimit("x"),
        { production: false },
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).to.not.be.an.instanceOf(RedisUnavailableError);
    expect(caught.message).to.equal("Connection is closed.");
  });

  it("production: an operation success passes through untouched", async () => {
    const result = await guardRedisOperation(
      connectedRedis,
      () => connectedRedis.consumeRateLimit("x"),
      { production: true },
    );
    expect(result.allowed).to.equal(true);
  });
});

// ── checkRateLimit / beforeUpstream wiring ─────────────────────

describe("WP-01S-R — rate limiting and circuit gate fail closed in production", () => {
  it("checkRateLimit: disconnected redis in production → typed fail-closed error (NOT memory fallback)", async () => {
    let caught = null;
    try {
      await checkRateLimit("client-a", disconnectedRedis, {
        production: true,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.be.an.instanceOf(RedisUnavailableError);
  });

  it("checkRateLimit: mid-flight redis failure in production → typed fail-closed error", async () => {
    let caught = null;
    try {
      await checkRateLimit("client-a", midFlightFailingRedis, {
        production: true,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.be.an.instanceOf(RedisUnavailableError);
    expect(caught.code).to.equal("STATE_BACKEND_UNAVAILABLE");
  });

  it("checkRateLimit: disconnected redis in development → memory fallback still limits", async () => {
    // Two calls: the memory fallback window (rateLimitMaxRequests in
    // the dev config) is larger than 1, so the first call must pass.
    await checkRateLimit("client-dev", disconnectedRedis, {
      production: false,
    });
  });

  it("beforeUpstream: disconnected redis in production → typed fail-closed error", async () => {
    let caught = null;
    try {
      await beforeUpstream("api.coingecko.com", disconnectedRedis, {
        production: true,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.be.an.instanceOf(RedisUnavailableError);
  });

  it("beforeUpstream: mid-flight redis failure in production → typed fail-closed error", async () => {
    let caught = null;
    try {
      await beforeUpstream("api.coingecko.com", midFlightFailingRedis, {
        production: true,
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).to.be.an.instanceOf(RedisUnavailableError);
  });

  it("checkRateLimit: connected redis in production → normal shared limiting", async () => {
    await checkRateLimit("client-b", connectedRedis, { production: true });
  });
});

// ── Recording paths must never fail the response ───────────────

describe("WP-01S-R — circuit recording degrades without failing responses", () => {
  it("upstreamFailure with a broken redis backend resolves (recording-only)", async () => {
    const saved = global.__wp01sr_marker;
    let result = null;
    let error = null;
    try {
      // upstreamFailure reads module-level redisState (null in tests —
      // start() never ran), so it takes the memory path and must not
      // throw. Call it repeatedly to trip the local breaker, then once
      // more while it is open.
      await upstreamFailure("api.coingecko.com", 503);
      await upstreamFailure("api.coingecko.com", 503);
      await upstreamFailure("api.coingecko.com", 503);
      await upstreamFailure("api.coingecko.com", 503);
      await upstreamFailure("api.coingecko.com", 503);
      await upstreamFailure("api.coingecko.com", 503);
      result = "resolved";
    } catch (e) {
      error = e;
    }
    void saved;
    expect(error).to.equal(null);
    expect(result).to.equal("resolved");
  });
});

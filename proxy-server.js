// ===============================================================
//         Weaver Secure Proxy Server
// ===============================================================
// Purpose: SSRF-hardened HTTP proxy for external crypto data APIs.
//
// State backend (rate limiting, circuit breaking): Redis in production;
// in-memory is available only during local development.
// ===============================================================

const express = require("express");
const axios = require("axios");
const cors = require("cors");
const { createState } = require("./server/redis-state");
const { Telemetry } = require("./server/telemetry");
const { loadConfig } = require("./server/config");
const {
  REASONS,
  OutboundPolicyError,
  PROVIDER_REGISTRY,
  MAX_REDIRECTS,
  isPrivateAddress,
  evaluateOutboundDestination,
  buildUpstreamRequest,
} = require("./server/outbound-policy");

const app = express();
const config = loadConfig();
const PORT = config.port;
const isProduction = config.production;
let allowedOrigins = config.origins;
if (!isProduction && !allowedOrigins.length)
  allowedOrigins = [
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:3000",
  ];

// Without this, req.ip is the direct socket peer — behind any reverse
// proxy/load balancer that's the proxy's own IP for every request, so
// per-client rate limiting (checkRateLimit below) silently collapses
// into one shared bucket for the whole app. Config enforces this is
// set in production (see server/config.js); 0 in dev means "no proxy
// in front, trust nothing," matching Express's own default.
// Express 5.x crashes when `trust proxy` is set to numeric 0 — the
// compiled trust function is not what proxy-addr expects, and every
// access to req.ip throws "Spread syntax requires ...iterable".
// Express 4.x treated 0 as "trust nothing" and it worked; preserve
// that behavior by passing false when the hop count is 0. A positive
// integer hop count still works as Express expects.
app.set("trust proxy", config.trustProxyHops || false);

// ── Outbound destination policy (WP-01S / S1) ──────────────────
//
// Every outbound request decision is made by the centralized policy
// module (server/outbound-policy.js): closed provider registry
// (PROVIDER_REGISTRY — the exact pre-WP-01S destination set), HTTPS
// only, parsed-URL component checks, embedded-credential and port
// rejection, private/reserved address classification (IPv4 and all
// IPv6 textual representations), one-shot DNS resolution with every
// returned record required public, and connection pinning so the HTTP
// client cannot re-resolve to an unauthorized address. proxy-server.js
// contains no destination policy of its own.

// Populated in start(). Never read before then.
let redisState = null;

const telemetry = new Telemetry({
  alertUrl: config.alertWebhookUrl,
  failureAlertThreshold: config.failureAlertThreshold,
});

// Legacy in-process fallbacks used only if redisState is somehow null.
// In normal operation the MemoryState backend handles these.
const memoryRateLimit = new Map();
const memoryCircuits = new Map();

async function checkRateLimit(identity) {
  // redisState is guaranteed non-null after start(). MemoryState also
  // reports connected=true, so this branch covers both backends.
  if (redisState && redisState.connected) {
    const result = await redisState.consumeRateLimit(identity, {
      windowMs: config.rateLimitWindowMs,
      maxRequests: config.rateLimitMaxRequests,
    });
    if (!result.allowed) throw new Error("Rate limit exceeded");
    return;
  }
  // Fallback if called before start() or if redisState is missing.
  const now = Date.now();
  const entry = memoryRateLimit.get(identity) || {
    count: 0,
    reset: now + config.rateLimitWindowMs,
  };
  if (now >= entry.reset) {
    entry.count = 0;
    entry.reset = now + config.rateLimitWindowMs;
  }
  if (++entry.count > config.rateLimitMaxRequests)
    throw new Error("Rate limit exceeded");
  memoryRateLimit.set(identity, entry);
}

async function beforeUpstream(hostname) {
  if (redisState && redisState.connected) {
    if ((await redisState.circuitOpen(hostname)).open)
      throw new Error(`Upstream circuit open for ${hostname}`);
    return;
  }
  const circuit = memoryCircuits.get(hostname);
  if (circuit && circuit.openUntil > Date.now())
    throw new Error(`Upstream circuit open for ${hostname}`);
  if (circuit) memoryCircuits.delete(hostname);
}

async function upstreamSuccess(hostname) {
  if (redisState && redisState.connected)
    await redisState.recordCircuitSuccess(hostname);
  else memoryCircuits.delete(hostname);
}

async function upstreamFailure(hostname, status) {
  let result;
  if (redisState && redisState.connected) {
    result = await redisState.recordCircuitFailure(hostname);
  } else {
    const circuit = memoryCircuits.get(hostname) || {
      failures: 0,
      openUntil: 0,
    };
    circuit.failures += 1;
    if (circuit.failures >= 5) circuit.openUntil = Date.now() + 30000;
    memoryCircuits.set(hostname, circuit);
    result = {
      failures: circuit.failures,
      opened: circuit.failures === 5,
      openUntil: circuit.openUntil,
    };
  }
  await telemetry.recordApiFailure(hostname, status || 0, redisState);
  if (result.opened)
    await telemetry.circuitOpened(hostname, result.failures, result.openUntil);
}

app.use(
  cors({
    origin: (origin, callback) =>
      !origin || allowedOrigins.includes(origin)
        ? callback(null, true)
        : callback(new Error("Origin not allowed by CORS")),
    methods: ["GET"],
    credentials: false,
  }),
);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

app.get("/proxy", async (req, res) => {
  try {
    await checkRateLimit(req.ip || req.connection.remoteAddress || "unknown");
    // The initial destination AND every redirect Location must pass
    // through the same centralized policy evaluation. Both calls are
    // fail-closed: any policy violation or uncertainty rejects before
    // any connection is attempted.
    let current = await evaluateOutboundDestination(req.query.url);
    let redirects = 0;

    while (true) {
      await beforeUpstream(current.url.hostname);
      let response;
      try {
        response = await axios(buildUpstreamRequest(current));

        if (response.status >= 500 || response.status === 429)
          await upstreamFailure(current.url.hostname, response.status);
        else await upstreamSuccess(current.url.hostname);
      } catch (error) {
        await upstreamFailure(current.url.hostname, error.response?.status);
        throw error;
      }

      if (![301, 302, 307, 308].includes(response.status)) {
        res.set(
          "Content-Type",
          response.headers["content-type"] || "application/json",
        );
        return res.status(response.status).send(response.data);
      }

      if (++redirects > MAX_REDIRECTS || !response.headers.location)
        throw new Error("Too many redirects");

      current = await evaluateOutboundDestination(
        new URL(response.headers.location, current.url).href,
      );
    }
  } catch (error) {
    let status = 500;
    let message = "Proxy request failed";
    let code = "PROXY_REQUEST_FAILED";
    let retryable = false;

    if (error instanceof OutboundPolicyError) {
      // Typed policy decision — mapped by reason, not by message text.
      // Every violation was determined BEFORE any network access.
      switch (error.reason) {
        case REASONS.MISSING_URL:
        case REASONS.INVALID_URL:
          [status, message, code] = [400, "Bad request", "INVALID_REQUEST"];
          break;
        case REASONS.DNS_RESOLUTION_FAILED:
          [status, message, code, retryable] = [
            504,
            "Upstream provider unavailable",
            "UPSTREAM_UNAVAILABLE",
            true,
          ];
          break;
        default:
          // PROTOCOL_NOT_PERMITTED, EMBEDDED_CREDENTIALS,
          // PORT_NOT_PERMITTED, DOMAIN_NOT_PERMITTED,
          // PRIVATE_ADDRESS, UNRESOLVED — all access denials.
          [status, message, code] = [403, "Access denied", "REQUEST_BLOCKED"];
      }
    } else if (error.message.includes("Rate limit"))
      [status, message, code, retryable] = [
        429,
        "Too many requests",
        "RATE_LIMITED",
        true,
      ];
    else if (error.message.includes("Upstream circuit open"))
      [status, message, code, retryable] = [
        503,
        "Upstream temporarily unavailable",
        "UPSTREAM_CIRCUIT_OPEN",
        true,
      ];
    else if (/not permitted|not allowed|Private|unresolved/.test(error.message))
      [status, message, code] = [403, "Access denied", "REQUEST_BLOCKED"];
    else if (/Invalid URL|Missing/.test(error.message))
      [status, message, code] = [400, "Bad request", "INVALID_REQUEST"];
    else if (error.response)
      [status, message, code, retryable] = [
        error.response.status || 502,
        "Upstream service error",
        "UPSTREAM_ERROR",
        true,
      ];
    else if (error.message.includes("Origin not allowed"))
      [status, message, code] = [
        403,
        "CORS origin not allowed",
        "CORS_ORIGIN_BLOCKED",
      ];
    else if (
      /timeout|timed out|ETIMEDOUT|ECONNRESET|ENETUNREACH|EAI_AGAIN/i.test(
        error.message,
      )
    )
      [status, message, code, retryable] = [
        504,
        "Upstream provider unavailable",
        "UPSTREAM_UNAVAILABLE",
        true,
      ];

    console.error(
      JSON.stringify({ event: "proxy_error", status, message: error.message }),
    );
    return res.status(status).json({
      error: code,
      message,
      retryable,
      requestId: req.headers["x-request-id"] || null,
    });
  }
});

// ── Health ─────────────────────────────────────────────────────
// Reports the actual backend in use. Only Redis can be "degraded" —
// the memory backend cannot disconnect.
app.get("/health", async (_req, res) => {
  const result = {
    service: "weaver-proxy",
    status: "ok",
    backend: redisState ? redisState.backend : "uninitialized",
    timestamp: new Date().toISOString(),
  };

  if (redisState && redisState.backend === "redis" && redisState.client) {
    try {
      await redisState.client.ping();
    } catch {
      result.status = "degraded";
      result.backend = "redis-unhealthy";
    }
  }

  res.status(result.status === "ok" ? 200 : 503).json(result);
});

// ── Ready ──────────────────────────────────────────────────────
app.get("/ready", (_req, res) => {
  const requiresRedis = isProduction;
  const ready =
    !requiresRedis || (redisState && redisState.backend === "redis");
  res.status(ready ? 200 : 503).json({
    ready,
    backend: redisState ? redisState.backend : "uninitialized",
  });
});

async function start() {
  redisState = await createState({
    url: config.redisUrl,
    required: isProduction,
    namespace: config.redisNamespace,
  });

  console.log(
    JSON.stringify({
      event: `shared_state_${redisState.backend}`,
      backend: redisState.backend,
    }),
  );

  return app.listen(PORT, () =>
    console.log(`Secure proxy listening on ${PORT}`),
  );
}

if (require.main === module)
  start().catch((error) => {
    console.error(
      JSON.stringify({ event: "proxy_start_failed", message: error.message }),
    );
    process.exit(1);
  });

// Compatibility exports: isPrivateAddress remains available (now the
// hardened policy-module classification). validateUrl is preserved as
// a thin throwing wrapper over the centralized policy for any legacy
// consumers; new code must use evaluateOutboundDestination directly.
async function validateUrl(urlString) {
  return evaluateOutboundDestination(urlString);
}

module.exports = {
  app,
  start,
  isPrivateAddress,
  validateUrl,
  getRedisState: () => redisState,
};

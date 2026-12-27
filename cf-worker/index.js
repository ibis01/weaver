// ================================================================
// cf-worker/index.js – Weaver's own CORS proxy
// ================================================================

import { handleMemeAlert } from "./src/meme-alert.js";

const ALLOWED_ORIGINS = [
  "https://ibis01.github.io",
  "http://localhost:3000",
  "http://localhost:5500",
  "http://localhost:8080",
  "http://127.0.0.1:5500",
];

const GOPLUS_EVM_BASE = "https://api.gopluslabs.io/api/v1/token_security";
const GOPLUS_SOLANA_BASE =
  "https://api.gopluslabs.io/api/v1/solana/token_security";
const ETHERSCAN_BASE = "https://api.etherscan.io/v2/api";
const HELIUS_PARSED_EVENTS_URL =
  "https://mainnet.helius-rpc.com/v1/parsed-events/transaction-history";
const PUMPFUN_PROGRAM_ID = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const CREATE_INSTRUCTION_NAMES = new Set(["create", "create_v2"]);

const MAX_HELIUS_PAGES = 3;
const HELIUS_PAGE_SIZE = 100;

const ALLOWED_EVM_CHAIN_IDS = new Set([
  "1",
  "56",
  "8453",
  "42161",
  "137",
  "43114",
  "10",
  "250",
  "25",
  "100",
]);

const ALLOWED_PROXY_HOSTS = new Set([
  "api.coinpaprika.com",
  "api.coinlore.net",
  "api.coinbase.com",
  "api.exchange.coinbase.com",
  "api.alternative.me",
  "api.dexscreener.com",
  "api.llama.fi",
  "api.binance.com",
  "api.kraken.com",
  "api.bybit.com",
  "api.gopluslabs.io",
  "api.etherscan.io",
  "api.polygonscan.com",
  "api.arbiscan.io",
  "api.snowtrace.io",
  "api.solscan.io",
  "ethereum.publicnode.com",
  "bsc-rpc.publicnode.com",
  "mainnet.helius-rpc.com",
  "eth.blockscout.com",
  "mempool.space",
  "www.coindesk.com",
  "cointelegraph.com",
  "decrypt.co",
]);

const CHAIN_TO_ETHERSCAN_ID = Object.freeze({
  ethereum: "1",
  bsc: "56",
  base: "8453",
  arbitrum: "42161",
  polygon: "137",
  optimism: "10",
  avalanche: "43114",
});

const EVM_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const FETCH_TIMEOUT_MS = 10000;
const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024;
const GOPLUS_RATE_LIMIT_CODE = 4029;
const GOPLUS_MAX_ATTEMPTS = 3;
const GOPLUS_BASE_DELAY_MS = 400;
const PROXY_CACHE_FRESH_SECONDS = 60;
const PROXY_CACHE_STALE_MAX_SECONDS = 600;
const GOPLUS_CACHE_FRESH_SECONDS = 300;
const GOPLUS_CACHE_STALE_MAX_SECONDS = 900;

const DAILY_BUDGETS = {
  goplus: 500,
  etherscan: 5000,
  helius: 50000,
};

function budgetKey(provider, date = new Date()) {
  const today = date.toISOString().slice(0, 10);
  return `budget:${provider}:${today}`;
}

async function checkAndIncrementBudget(env, provider) {
  if (!env?.MEME_ALERTS) return true;
  const key = budgetKey(provider);
  try {
    const current = Number(await env.MEME_ALERTS.get(key)) || 0;
    const limit = DAILY_BUDGETS[provider] || 1000;
    if (current >= limit) {
      console.warn(
        `[Budget] ${provider} daily limit reached (${current}/${limit})`,
      );
      return false;
    }
    await env.MEME_ALERTS.put(key, String(current + 1), {
      expirationTtl: 2 * 24 * 60 * 60,
    });
    return true;
  } catch (e) {
    console.error(`[Budget] Check failed for ${provider}:`, e.message);
    return true;
  }
}

// ── Per-IP fixed-window rate limiting (KV, eventually consistent) ──
// Flood guard for the write/proxy surface. Approximate by design: KV is
// eventually consistent, so concurrent requests inside one window may
// slightly overshoot the limit. The limiter FAILS OPEN when KV is
// unavailable — a storage outage must never take the read/probe paths
// down with it. Limits chosen generously above legitimate client
// behavior (client scans fire at most a few posts per session).
const RATE_LIMITS = {
  "meme-alert-post": { limit: 20, windowSeconds: 300 },
  "provenance-post": { limit: 30, windowSeconds: 300 },
  "signal-post": { limit: 30, windowSeconds: 300 },
  "etherscan-post": { limit: 30, windowSeconds: 300 },
  "helius-post": { limit: 30, windowSeconds: 300 },
  "solana-post": { limit: 30, windowSeconds: 300 },
  "proxy": { limit: 120, windowSeconds: 60 },
  "goplus-get": { limit: 60, windowSeconds: 60 },
  "discovery-scan": { limit: 3, windowSeconds: 900 },
};

function clientIp(request) {
  const cip = request.headers.get("CF-Connecting-IP");
  if (cip) return cip;
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return "unknown";
}

async function rateLimit(request, env, bucket) {
  const cfg = RATE_LIMITS[bucket];
  if (!cfg || !env?.MEME_ALERTS) return null; // fail-open, see comment above
  try {
    const ip = clientIp(request);
    const windowId = Math.floor(Date.now() / 1000 / cfg.windowSeconds);
    const key = `rl:${bucket}:${ip}:${windowId}`;
    const current = Number(await env.MEME_ALERTS.get(key)) || 0;
    if (current >= cfg.limit) {
      const elapsed = Math.floor((Date.now() / 1000) % cfg.windowSeconds);
      return { retryAfter: Math.max(1, cfg.windowSeconds - elapsed) };
    }
    await env.MEME_ALERTS.put(key, String(current + 1), {
      expirationTtl: Math.max(cfg.windowSeconds * 2, 120),
    });
    return null;
  } catch (e) {
    console.warn(`[RateLimit] failed open for ${bucket}:`, e && e.message);
    return null;
  }
}

function tooManyRequests(headers, retryAfter) {
  return jsonResponse(
    { error: "Rate limit exceeded", code: "RATE_LIMITED", retryable: true },
    429,
    { ...headers, "Retry-After": String(retryAfter) },
  );
}

// Constant-shape comparison for admin tokens: hash both sides so the
// comparison cost does not depend on where the first differing byte is.
async function secretsMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

const __inflightFetches = new Map();

const DISCOVERY_KV_KEY = "discovery:snapshot:latest";
const SUPPORTED_DISCOVERY_CHAINS = new Set([
  "ethereum",
  "solana",
  "base",
  "bsc",
  "arbitrum",
]);

// ── D1 Snapshot Helper ──
async function insertSnapshot(
  env,
  chain,
  address,
  priceUsd,
  liquidityUsd,
  observedAt,
  source = "dexscreener",
) {
  if (!env?.weaver_snapshots) {
    console.warn("[Snapshot] D1 binding missing");
    return false;
  }
  try {
    await env.weaver_snapshots
      .prepare(
        `INSERT OR IGNORE INTO price_snapshots (chain, address, price_usd, liquidity_usd, observed_at, source)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(chain, address, priceUsd, liquidityUsd, observedAt, source)
      .run();
    return true;
  } catch (e) {
    console.error("[Snapshot] Insert failed:", e.message);
    return false;
  }
}

async function fetchJsonSafe(url, label) {
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[Discovery] ${label} HTTP ${res.status}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn(`[Discovery] ${label} failed:`, e.message);
    return null;
  }
}

// ── Discovery v3 — multi-source candidate pipeline ──────────────────
// Mirrors the client-side fallback crawler (js/features/gems.js):
//   1. DEX Screener token boosts   (community-boosted tokens)
//   2. DEX Screener token profiles (recently published profiles)
//   3. CoinPaprika tickers ranked by |24h % change| → per-symbol DEX search
//   4. Batched DEX Screener token lookup for boost/profile addresses
// Candidates are deduped by chain+address (highest-liquidity pair wins),
// filtered to supported chains, ranked by liquidity, and capped. Each
// snapshot token carries REAL market fields (volume24h, priceChange,
// pairCreatedAt, pairAddress) so the client scorer receives genuine
// momentum inputs instead of the zeroed placeholders that previously
// starved the ≥70 persistence gate. See docs/phase-2/paper-trial-log.md
// §"Operational repair — discovery feed restored" (2026-11-11).
const DISCOVERY_TOKEN_CAP = 40;
const DISCOVERY_BATCH_ADDRESSES = 30;
const DISCOVERY_TRENDING_SYMBOLS = 8;
const COINPAPRIKA_TICKERS_URL =
  "https://api.coinpaprika.com/v1/tickers?quotes=USD&limit=250";

async function fetchTrendingSymbols() {
  const data = await fetchJsonSafe(COINPAPRIKA_TICKERS_URL, "coinpaprika");
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (t) =>
        t &&
        t.symbol &&
        t.quotes &&
        t.quotes.USD &&
        Number.isFinite(t.quotes.USD.percent_change_24h),
    )
    .sort(
      (a, b) =>
        Math.abs(b.quotes.USD.percent_change_24h) -
        Math.abs(a.quotes.USD.percent_change_24h),
    )
    .slice(0, DISCOVERY_TRENDING_SYMBOLS)
    .map((t) => String(t.symbol).toLowerCase())
    .filter(Boolean);
}

function collectCandidatePairs(rawPairs, sources) {
  const out = [];
  if (!Array.isArray(rawPairs)) return out;
  for (const p of rawPairs) {
    if (!p || !p.baseToken || typeof p.baseToken.address !== "string") continue;
    if (!SUPPORTED_DISCOVERY_CHAINS.has(p.chainId)) continue;
    out.push({ pair: p, sources });
  }
  return out;
}

async function runDiscoveryScan(env) {
  console.log("[Discovery] Starting scheduled scan (v3 multi-source)...");

  const errors = [];
  const sourceCounts = {
    "dex-boosts": 0,
    "dex-profiles": 0,
    "coinpaprika-trending": 0,
    "dex-market-pair": 0,
  };

  try {
    // ── 1. Boosts + profiles + trending symbols (parallel) ─────────
    const [boostsRes, profilesRes] = await Promise.all([
      fetchJsonSafe(
        "https://api.dexscreener.com/token-boosts/latest/v1",
        "token-boosts",
      ),
      fetchJsonSafe(
        "https://api.dexscreener.com/token-profiles/latest/v1",
        "token-profiles",
      ),
    ]);
    const trendingSymbols = await fetchTrendingSymbols();

    const boosts = Array.isArray(boostsRes) ? boostsRes : [];
    const profiles = Array.isArray(profilesRes) ? profilesRes : [];
    if (!boostsRes) errors.push("token-boosts unavailable");
    if (!profilesRes) errors.push("token-profiles unavailable");

    // ── 2. Boost/profile addresses → batched pair lookup ───────────
    const boostAddresses = boosts
      .map((b) => b && b.tokenAddress)
      .filter((a) => typeof a === "string" && a);
    const profileAddresses = profiles
      .map((p) => p && p.tokenAddress)
      .filter((a) => typeof a === "string" && a);
    const batchAddresses = [
      ...new Set([...boostAddresses, ...profileAddresses]),
    ].slice(0, DISCOVERY_BATCH_ADDRESSES);

    let batchPairs = [];
    if (batchAddresses.length) {
      const batchRes = await fetchJsonSafe(
        "https://api.dexscreener.com/latest/dex/tokens/" +
          batchAddresses.join(","),
        "batch-tokens",
      );
      const pairs = batchRes && Array.isArray(batchRes.pairs) ? batchRes.pairs : [];
      const boostSet = new Set(boostAddresses);
      const profileSet = new Set(profileAddresses);
      batchPairs = collectCandidatePairs(pairs, []).map(({ pair }) => {
        const sources = ["dex-market-pair"];
        if (boostSet.has(pair.baseToken.address)) sources.unshift("dex-boosts");
        if (profileSet.has(pair.baseToken.address)) sources.unshift("dex-profiles");
        return { pair, sources };
      });
    }

    // ── 3. Trending symbols → per-symbol DEX search ────────────────
    const searchResults = await Promise.allSettled(
      trendingSymbols.map((symbol) =>
        fetchJsonSafe(
          "https://api.dexscreener.com/latest/dex/search?q=" +
            encodeURIComponent(symbol),
          `search:${symbol}`,
        ),
      ),
    );
    const trendingPairs = [];
    for (const r of searchResults) {
      if (r.status !== "fulfilled" || !r.value) continue;
      const pairs = Array.isArray(r.value.pairs) ? r.value.pairs : [];
      trendingPairs.push(
        ...collectCandidatePairs(pairs, ["coinpaprika-trending", "dex-search"]),
      );
    }

    // ── 4. Dedupe by chain+address, keep highest-liquidity pair ────
    const byKey = new Map();
    const consider = ({ pair, sources }) => {
      const key = `${pair.chainId}:${pair.baseToken.address}`;
      const liquidity = Number(pair.liquidity && pair.liquidity.usd) || 0;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { pair, sources: [...sources], liquidity });
        return;
      }
      const merged = new Set([...existing.sources, ...sources]);
      if (liquidity > existing.liquidity) {
        byKey.set(key, { pair, sources: [...merged], liquidity });
      } else {
        existing.sources = [...merged];
      }
    };
    batchPairs.forEach(consider);
    trendingPairs.forEach(consider);

    // Rank by liquidity and cap
    const ranked = [...byKey.values()]
      .sort((a, b) => b.liquidity - a.liquidity)
      .slice(0, DISCOVERY_TOKEN_CAP);
    for (const { sources } of ranked) {
      for (const s of sources) {
        if (s in sourceCounts) sourceCounts[s]++;
      }
    }

    // ── 5. Enrich (GoPlus security, ethereum only, budget-checked) ─
    const now = Date.now();
    const enrichedTokens = [];
    for (const { pair, sources } of ranked) {
      const chainId = pair.chainId;
      const address = pair.baseToken.address;
      let secData = null;

      if (chainId === "ethereum") {
        const hasBudget = await checkAndIncrementBudget(env, "goplus");
        if (hasBudget) {
          try {
            const url = `${GOPLUS_EVM_BASE}/1?contract_addresses=${address}`;
            const data = await fetchJsonSafe(url, `goplus:${address}`);
            if (data && data.code === 1 && data.result) {
              secData = data.result[address.toLowerCase()] || null;
            }
          } catch (err) {
            console.warn(
              `[Discovery] GoPlus failed for ${pair.baseToken.symbol}:`,
              err.message,
            );
          }
        } else {
          console.warn(
            `[Discovery] Skipping GoPlus for ${pair.baseToken.symbol} — budget exhausted`,
          );
        }
      }

      const priceUsd = Number(pair.priceUsd);
      const liquidityUsd = Number(pair.liquidity && pair.liquidity.usd) || 0;
      const vol = pair.volume || {};
      const pc = pair.priceChange || {};
      const finite = (v) => Number.isFinite(Number(v)) ? Number(v) : null;

      enrichedTokens.push({
        address,
        symbol: pair.baseToken.symbol || null,
        chainId,
        pairAddress: pair.pairAddress || null,
        priceUsd: finite(priceUsd),
        liquidity: liquidityUsd,
        // Real market fields — consumed by the client scorer (v3)
        volume24h: finite(vol.h24),
        priceChange: {
          h1: finite(pc.h1),
          h6: finite(pc.h6),
          h24: finite(pc.h24),
        },
        pairCreatedAt: finite(pair.pairCreatedAt),
        txns24h: pair.txns && pair.txns.h24 ? finite(pair.txns.h24.buys) : null,
        security: secData,
        sources,
      });

      // Persist snapshot to D1
      if (Number.isFinite(priceUsd)) {
        await insertSnapshot(
          env,
          chainId,
          address,
          priceUsd,
          liquidityUsd,
          now,
          "dexscreener",
        );
      }
    }

    const snapshot = {
      _meta: {
        generatedAt: now,
        generatedAtIso: new Date(now).toISOString(),
        staleAfter: now + 30 * 60 * 1000,
        source: "worker-cron",
        chains: [...SUPPORTED_DISCOVERY_CHAINS],
        methodologyVersion: "discovery-v3",
        sourceCounts,
        errors,
      },
      timestamp: now,
      tokenCount: enrichedTokens.length,
      tokens: enrichedTokens,
    };

    try {
      await env.MEME_ALERTS.put(DISCOVERY_KV_KEY, JSON.stringify(snapshot));
      console.log(
        `[Discovery] Scan complete. Saved ${enrichedTokens.length} tokens ` +
          `(sources: ${JSON.stringify(sourceCounts)}) to KV and D1.`,
      );
      return { ok: true, tokenCount: enrichedTokens.length, sourceCounts, errors };
    } catch (e) {
      console.error("[Discovery] KV write failed:", e.message);
      return { ok: false, error: `kv-write: ${e.message}`, sourceCounts, errors };
    }
  } catch (error) {
    console.error("[Discovery] Scan failed:", error.message);
    return { ok: false, error: error.message, sourceCounts, errors };
  }
}

async function fetchUpstreamCaptured(effectiveTarget, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const upstream = await fetch(effectiveTarget, {
      ...init,
      signal: controller.signal,
    });
    if (upstream.ok) {
      const text = await readTextWithCap(upstream);
      const contentType =
        upstream.headers.get("content-type") || "application/json";
      return { ok: true, status: upstream.status, text, contentType };
    }
    const errorText = await upstream.text().catch(() => "");
    return { ok: false, status: upstream.status, errorText };
  } catch (e) {
    return { ok: false, status: 0, networkError: true };
  } finally {
    clearTimeout(timer);
  }
}

function fetchWithCoalesce(effectiveTarget, init, method) {
  if (method !== "GET") return fetchUpstreamCaptured(effectiveTarget, init);
  const existing = __inflightFetches.get(effectiveTarget);
  if (existing) return existing;
  const p = fetchUpstreamCaptured(effectiveTarget, init).finally(() => {
    __inflightFetches.delete(effectiveTarget);
  });
  __inflightFetches.set(effectiveTarget, p);
  return p;
}

function corsHeaders(origin) {
  // Emit Access-Control-Allow-Origin ONLY for allowlisted origins.
  // Previously a disallowed/no-origin request got "null" — which the
  // browser treats as a valid match for an Origin: null (sandboxed
  // iframe / redirected cross-origin) request, widening the CORS
  // surface beyond the allowlist. Omitting the header is the strict,
  // correct behavior.
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (ALLOWED_ORIGINS.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

async function readTextWithCap(resp) {
  const declared = Number(resp.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_UPSTREAM_BYTES) {
    throw new Error("Upstream response too large (declared)");
  }
  const text = await resp.text();
  if (text.length > MAX_UPSTREAM_BYTES) {
    throw new Error("Upstream response too large (actual)");
  }
  return text;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitter(ms) {
  return Math.floor(Math.random() * ms);
}

async function fetchGoPlusOnce(upstreamUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const headers = { "User-Agent": "WeaverProxy/1.0" };
  try {
    const resp = await fetch(upstreamUrl, {
      signal: controller.signal,
      headers,
      redirect: "manual",
    });
    const text = await readTextWithCap(resp);
    return { status: resp.status, text };
  } finally {
    clearTimeout(timeout);
  }
}

async function relay(upstreamUrl, headers) {
  let lastPayload = null;
  for (let attempt = 0; attempt < GOPLUS_MAX_ATTEMPTS; attempt++) {
    let result;
    try {
      result = await fetchGoPlusOnce(upstreamUrl);
    } catch (e) {
      console.error("[relay] GoPlus fetch failed:", e && e.message);
      return jsonResponse(
        { code: 0, message: "Upstream fetch failed" },
        502,
        headers,
      );
    }
    let parsed = null;
    try {
      parsed = JSON.parse(result.text);
    } catch (_) {
      return new Response(result.text, {
        status: result.status,
        headers: { "Content-Type": "application/json", ...headers },
      });
    }
    const isRateLimited = parsed && parsed.code === GOPLUS_RATE_LIMIT_CODE;
    if (!isRateLimited) {
      return new Response(result.text, {
        status: result.status,
        headers: { "Content-Type": "application/json", ...headers },
      });
    }
    lastPayload = parsed;
    if (attempt < GOPLUS_MAX_ATTEMPTS - 1) {
      const delay = GOPLUS_BASE_DELAY_MS * Math.pow(2, attempt) + jitter(250);
      await sleep(delay);
    }
  }
  return jsonResponse(
    {
      code: GOPLUS_RATE_LIMIT_CODE,
      message:
        lastPayload && lastPayload.message
          ? lastPayload.message
          : "GoPlus rate limit exceeded after retries.",
    },
    429,
    headers,
  );
}

async function relayGoPlus(upstreamUrl, headers, env, ctx) {
  const cache = caches.default;
  const cacheKey = new Request(upstreamUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const cachedAt = Number(cached.headers.get("X-Weaver-Cached-At") || 0);
    const age = (Date.now() - cachedAt) / 1000;
    if (age <= GOPLUS_CACHE_FRESH_SECONDS) {
      const body = await cached.text();
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Weaver-Goplus-Cache": "HIT",
          ...headers,
        },
      });
    }
  }
  const response = await relay(upstreamUrl, headers, env);
  if (response.status === 200) {
    const body = await response.clone().text();
    try {
      const parsed = JSON.parse(body);
      if (parsed.code === 1) {
        const toCache = new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${GOPLUS_CACHE_STALE_MAX_SECONDS}`,
            "X-Weaver-Cached-At": String(Date.now()),
          },
        });
        if (ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(cache.put(cacheKey, toCache));
        } else {
          await cache.put(cacheKey, toCache);
        }
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "X-Weaver-Goplus-Cache": "MISS",
            ...headers,
          },
        });
      }
    } catch (_) {}
  }
  return response;
}

async function relayEtherscanDeployer(env, chainId, address, headers, ctx) {
  if (!env || typeof env.ETHERSCAN_KEY !== "string" || !env.ETHERSCAN_KEY) {
    return jsonResponse(
      { error: "Etherscan not configured on this Worker (set ETHERSCAN_KEY)" },
      503,
      headers,
    );
  }
  // ── KV cache (24h TTL) ─────────────────────────────────
  // Etherscan rate-limits the shared Cloudflare egress pool, which
  // turned repeated deployer lookups into 502 loops. A deployer's
  // contract-creation history is effectively immutable, so cache the
  // successful response for 24h in the existing MEME_ALERTS namespace
  // under a dedicated prefix (same pattern as weaver:meme:alert:v2:*).
  // Cache reads happen BEFORE the budget check: a hit must not consume
  // the daily Etherscan budget.
  const DEPLOYER_CACHE_TTL_SECONDS = 86400;
  const deployerCacheKey =
    "weaver:deployer:v1:" + String(chainId) + ":" + String(address);
  if (env.MEME_ALERTS && typeof env.MEME_ALERTS.get === "function") {
    try {
      const cached = await env.MEME_ALERTS.get(deployerCacheKey, "json");
      if (cached && typeof cached === "object") {
        return jsonResponse(cached, 200, {
          ...headers,
          "X-Weaver-Deployer-Cache": "HIT",
        });
      }
    } catch (e) {
      console.error(
        "[relayEtherscanDeployer] cache read failed:",
        e && e.message,
      );
    }
  }
  const hasBudget = await checkAndIncrementBudget(env, "etherscan");
  if (!hasBudget) {
    return jsonResponse(
      {
        error: "Etherscan daily budget exhausted",
        code: "BUDGET_EXHAUSTED",
        retryable: true,
      },
      429,
      headers,
    );
  }
  const url =
    `${ETHERSCAN_BASE}?chainid=${encodeURIComponent(chainId)}` +
    `&module=account&action=txlist` +
    `&address=${encodeURIComponent(address)}` +
    `&sort=asc` +
    `&apikey=${encodeURIComponent(env.ETHERSCAN_KEY)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let upstreamResp;
  let upstreamText;
  try {
    upstreamResp = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "WeaverProxy/1.0", Accept: "application/json" },
      redirect: "manual",
    });
    upstreamText = await readTextWithCap(upstreamResp);
  } catch (e) {
    console.error("[relayEtherscanDeployer] fetch failed:", e && e.message);
    return jsonResponse(
      { error: "Etherscan upstream unavailable" },
      502,
      headers,
    );
  } finally {
    clearTimeout(timeout);
  }
  if (!upstreamResp.ok) {
    const status = upstreamResp.status;
    const isRateLimited = status === 429;
    return jsonResponse(
      {
        error: `Etherscan upstream returned HTTP ${status}`,
        code: isRateLimited
          ? "ETHERSCAN_RATE_LIMITED"
          : "ETHERSCAN_UPSTREAM_ERROR",
        retryable: true,
      },
      isRateLimited ? 429 : 502,
      headers,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(upstreamText);
  } catch (e) {
    return jsonResponse(
      { error: "Etherscan returned a non-JSON response" },
      502,
      headers,
    );
  }
  if (!parsed || typeof parsed !== "object") {
    return jsonResponse(
      { error: "Etherscan returned an unexpected shape" },
      502,
      headers,
    );
  }
  const status = parsed.status;
  const message = typeof parsed.message === "string" ? parsed.message : "";
  const result = parsed.result;
  if (status === "0") {
    const lower = message.toLowerCase();
    if (lower.includes("no transactions found")) {
      return jsonResponse(
        {
          deployer: address,
          chainId,
          contracts: [],
          truncated: false,
          source: "etherscan",
        },
        200,
        headers,
      );
    }
    if (lower.includes("rate limit") || lower.includes("max rate")) {
      return jsonResponse(
        {
          error: "Etherscan rate limit reached",
          code: "ETHERSCAN_RATE_LIMITED",
          retryable: true,
        },
        429,
        headers,
      );
    }
    return jsonResponse(
      {
        error: `Etherscan rejected the request`,
        code: "ETHERSCAN_UPSTREAM_ERROR",
        retryable: false,
      },
      502,
      headers,
    );
  }
  if (!Array.isArray(result)) {
    return jsonResponse(
      { error: "Etherscan returned a non-array result" },
      502,
      headers,
    );
  }
  const contracts = [];
  for (const tx of result) {
    if (!tx || typeof tx !== "object") continue;
    const contractAddress =
      typeof tx.contractAddress === "string" ? tx.contractAddress.trim() : "";
    if (
      !contractAddress ||
      contractAddress === "0x" ||
      contractAddress.length < 42
    )
      continue;
    if (!EVM_ADDRESS_PATTERN.test(contractAddress)) continue;
    const blockNumber = Number(tx.blockNumber);
    const timestamp = Number(tx.timeStamp);
    contracts.push({
      address: contractAddress.toLowerCase(),
      txHash: typeof tx.hash === "string" ? tx.hash : null,
      blockNumber: Number.isFinite(blockNumber) ? blockNumber : null,
      deployedAt: Number.isFinite(timestamp) ? timestamp * 1000 : null,
    });
  }
  const successPayload = {
    deployer: address,
    chainId,
    contracts,
    truncated: result.length >= 10000,
    source: "etherscan",
  };
  // Cache the success response. Only successes are cached — errors,
  // rate limits, and budget exhaustion are never cached (fail-explicit).
  if (
    env.MEME_ALERTS &&
    typeof env.MEME_ALERTS.put === "function" &&
    typeof DEPLOYER_CACHE_TTL_SECONDS === "number"
  ) {
    try {
      const put = env.MEME_ALERTS.put(
        deployerCacheKey,
        JSON.stringify(successPayload),
        { expirationTtl: DEPLOYER_CACHE_TTL_SECONDS },
      );
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(put.catch(() => {}));
      }
    } catch (e) {
      console.error(
        "[relayEtherscanDeployer] cache write failed:",
        e && e.message,
      );
    }
  }
  return jsonResponse(successPayload, 200, {
    ...headers,
    "X-Weaver-Deployer-Cache": "MISS",
  });
}

async function relayHeliusDeployer(env, address, headers) {
  if (!env || typeof env.HELIUS_KEY !== "string" || !env.HELIUS_KEY) {
    return jsonResponse(
      { error: "Helius not configured on this Worker (set HELIUS_KEY)" },
      503,
      headers,
    );
  }
  const hasBudget = await checkAndIncrementBudget(env, "helius");
  if (!hasBudget) {
    return jsonResponse(
      {
        error: "Helius daily budget exhausted",
        code: "BUDGET_EXHAUSTED",
        retryable: true,
      },
      429,
      headers,
    );
  }
  const url = `${HELIUS_PARSED_EVENTS_URL}?api-key=${encodeURIComponent(env.HELIUS_KEY)}`;
  const contracts = [];
  let paginationToken = null;
  let pagesFetched = 0;
  let truncated = false;
  while (pagesFetched < MAX_HELIUS_PAGES) {
    const body = {
      address,
      limit: HELIUS_PAGE_SIZE,
      sortOrder: "desc",
      commitment: "confirmed",
    };
    if (paginationToken) body.paginationToken = paginationToken;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let resp;
    let text;
    try {
      resp = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "WeaverProxy/1.0",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        redirect: "manual",
      });
      text = await readTextWithCap(resp);
    } catch (e) {
      if (pagesFetched === 0) {
        return jsonResponse(
          { error: "Helius upstream unavailable" },
          502,
          headers,
        );
      }
      truncated = true;
      break;
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) {
      if (resp.status === 429) {
        return jsonResponse(
          {
            error: "Helius rate limit reached",
            code: "HELIUS_RATE_LIMITED",
            retryable: true,
          },
          429,
          headers,
        );
      }
      if (pagesFetched === 0) {
        return jsonResponse(
          { error: `Helius upstream returned HTTP ${resp.status}` },
          502,
          headers,
        );
      }
      truncated = true;
      break;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      return jsonResponse(
        { error: "Helius returned a non-JSON response" },
        502,
        headers,
      );
    }
    const data = parsed && Array.isArray(parsed.data) ? parsed.data : [];
    for (const entry of data) {
      if (!entry || entry.parserStatus !== "OK") continue;
      const inner = entry.parsed;
      if (!inner || inner.transactionStatus !== "OK") continue;
      const instructions = Array.isArray(inner.instructions)
        ? inner.instructions
        : [];
      for (const ix of instructions) {
        if (!ix || typeof ix !== "object") continue;
        if (ix.programId !== PUMPFUN_PROGRAM_ID) continue;
        if (!CREATE_INSTRUCTION_NAMES.has(ix.instructionName)) continue;
        const decoded = ix.decoded;
        if (!decoded || typeof decoded !== "object") continue;
        const accounts = Array.isArray(decoded.accounts)
          ? decoded.accounts
          : [];
        const args =
          decoded.args && typeof decoded.args === "object" ? decoded.args : {};
        const findAccount = (role) => {
          const hit = accounts.find((a) => a && a.name === role);
          return hit && typeof hit.pubkey === "string" ? hit.pubkey : null;
        };
        const mint = findAccount("mint");
        if (typeof mint !== "string" || !mint) continue;
        const creator =
          (typeof args.creator === "string" && args.creator) ||
          findAccount("creator") ||
          findAccount("user") ||
          null;
        contracts.push({
          address: mint,
          txHash: typeof entry.signature === "string" ? entry.signature : null,
          deployedAt: null,
          slot: Number.isFinite(inner.slot) ? inner.slot : null,
          creator,
        });
      }
    }
    paginationToken =
      parsed && typeof parsed.paginationToken === "string"
        ? parsed.paginationToken
        : null;
    pagesFetched += 1;
    if (!paginationToken) break;
  }
  if (paginationToken && pagesFetched >= MAX_HELIUS_PAGES) truncated = true;
  return jsonResponse(
    {
      deployer: address,
      contracts,
      truncated,
      pagesFetched,
      source: "helius",
    },
    200,
    headers,
  );
}

async function relayAllowedProxy(request, url, headers, ctx, env) {
  const target = url.searchParams.get("url");
  if (!target)
    return jsonResponse({ error: "Missing url param" }, 400, headers);
  const targetUrl = (() => {
    try {
      return new URL(target);
    } catch {
      return null;
    }
  })();
  if (!targetUrl) return jsonResponse({ error: "Invalid url" }, 400, headers);
  if (targetUrl.protocol !== "https:") {
    return jsonResponse({ error: "Only https is allowed" }, 400, headers);
  }
  if (!ALLOWED_PROXY_HOSTS.has(targetUrl.hostname)) {
    return jsonResponse(
      { error: `Host not allowed: ${targetUrl.hostname}` },
      403,
      headers,
    );
  }
  let effectiveTarget = targetUrl.toString();
  if (
    targetUrl.hostname === "mainnet.helius-rpc.com" &&
    env &&
    typeof env.HELIUS_KEY === "string" &&
    env.HELIUS_KEY
  ) {
    const keyed = new URL(targetUrl.toString());
    keyed.searchParams.set("api-key", env.HELIUS_KEY);
    effectiveTarget = keyed.toString();
  } else if (
    targetUrl.hostname === "mainnet.helius-rpc.com" &&
    (!env || !env.HELIUS_KEY)
  ) {
    return jsonResponse(
      { error: "Helius RPC not configured on this Worker (set HELIUS_KEY)" },
      503,
      headers,
    );
  }
  const method = request.method === "POST" ? "POST" : "GET";
  const upstreamHeaders = {
    Accept: "application/json",
    "User-Agent": "WeaverProxy/1.0",
  };
  const init = { method, headers: upstreamHeaders, redirect: "manual" };
  if (method === "POST") {
    const rawBody = await request.text();
    if (rawBody.length > 1024 * 1024) {
      return jsonResponse(
        { error: "Request body too large (max 1MB)" },
        413,
        headers,
      );
    }
    init.body = rawBody;
    init.headers["Content-Type"] = "application/json";
  }
  const cache = caches.default;
  const cacheKey = new Request(effectiveTarget, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  let cachedResponse = null;
  let cachedAge = Infinity;
  if (method === "GET") {
    cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      const cachedAt = Number(
        cachedResponse.headers.get("X-Weaver-Cached-At") || 0,
      );
      cachedAge = (Date.now() - cachedAt) / 1000;
      if (cachedAge <= PROXY_CACHE_FRESH_SECONDS) {
        const body = await cachedResponse.text();
        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type":
              cachedResponse.headers.get("Content-Type") || "application/json",
            "X-Weaver-Cache": "HIT",
            ...headers,
          },
        });
      }
    }
  }
  const captured = await fetchWithCoalesce(effectiveTarget, init, method);
  const upstreamOk = captured.ok;
  const text = captured.ok ? captured.text : null;
  if (upstreamOk && text !== null) {
    const contentType = captured.contentType || "application/json";
    if (method === "GET") {
      const toCache = new Response(text, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": `public, max-age=${PROXY_CACHE_STALE_MAX_SECONDS}`,
          "X-Weaver-Cached-At": String(Date.now()),
        },
      });
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(cache.put(cacheKey, toCache.clone()));
      } else {
        await cache.put(cacheKey, toCache.clone());
      }
    }
    return new Response(text, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Weaver-Cache": cachedResponse ? "REVALIDATED" : "MISS",
        ...headers,
      },
    });
  }
  if (
    method === "GET" &&
    cachedResponse &&
    cachedAge <= PROXY_CACHE_STALE_MAX_SECONDS
  ) {
    const staleBody = await cachedResponse.text();
    return new Response(staleBody, {
      status: 200,
      headers: {
        "Content-Type":
          cachedResponse.headers.get("Content-Type") || "application/json",
        "X-Weaver-Cache": "STALE",
        "X-Weaver-Stale-Age": String(Math.floor(cachedAge)),
        ...headers,
      },
    });
  }
  if (!captured.networkError && captured.status > 0) {
    const errorBody =
      captured.errorText ||
      JSON.stringify({ error: `Upstream returned HTTP ${captured.status}` });
    return new Response(errorBody, {
      status: captured.status,
      headers: {
        "Content-Type": "application/json",
        "X-Weaver-Cache": "NONE",
        ...headers,
      },
    });
  }
  return jsonResponse(
    { error: "Upstream fetch failed (timeout or network error)" },
    502,
    { ...headers, "X-Weaver-Cache": "NONE" },
  );
}

async function handleEtherscanDeployerRequest(request, env, headers, ctx) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: "Invalid JSON body" }, 400, headers);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "Invalid request body" }, 400, headers);
  }
  const chain =
    typeof body.chain === "string" ? body.chain.trim().toLowerCase() : "";
  const address =
    typeof body.deployerAddress === "string" ? body.deployerAddress.trim() : "";
  const chainId = CHAIN_TO_ETHERSCAN_ID[chain];
  if (!chainId) {
    return jsonResponse(
      { error: `Unsupported chain: ${chain || "(missing)"}` },
      400,
      headers,
    );
  }
  if (!EVM_ADDRESS_PATTERN.test(address)) {
    return jsonResponse(
      {
        error: "deployerAddress must be a 0x-prefixed 40-character hex string",
      },
      400,
      headers,
    );
  }
  return relayEtherscanDeployer(
    env,
    chainId,
    address.toLowerCase(),
    headers,
    ctx,
  );
}

async function handleHeliusDeployerRequest(request, env, headers) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: "Invalid JSON body" }, 400, headers);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ error: "Invalid request body" }, 400, headers);
  }
  const chain =
    typeof body.chain === "string" ? body.chain.trim().toLowerCase() : "";
  const address =
    typeof body.deployerAddress === "string" ? body.deployerAddress.trim() : "";
  if (chain !== "solana") {
    return jsonResponse(
      { error: `Unsupported chain for Helius: ${chain || "(missing)"}` },
      400,
      headers,
    );
  }
  if (!SOLANA_ADDRESS_PATTERN.test(address)) {
    return jsonResponse(
      { error: "deployerAddress must be a base58 Solana address" },
      400,
      headers,
    );
  }
  return relayHeliusDeployer(env, address, headers);
}

async function handleRequest(request, env, ctx) {
  const originHeader = request.headers.get("Origin");
  const origin = originHeader || "";
  const headers = corsHeaders(origin);
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (originHeader !== null && !ALLOWED_ORIGINS.includes(origin)) {
    return jsonResponse({ error: "Origin not allowed" }, 403, headers);
  }
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);

  if (
    parts.length === 2 &&
    parts[0] === "etherscan" &&
    parts[1] === "deployer"
  ) {
    if (request.method !== "POST")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const limited = await rateLimit(request, env, "etherscan-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    return handleEtherscanDeployerRequest(request, env, headers, ctx);
  }

  if (parts.length === 2 && parts[0] === "helius" && parts[1] === "deployer") {
    if (request.method !== "POST")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const limited = await rateLimit(request, env, "helius-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    return handleHeliusDeployerRequest(request, env, headers);
  }

  if (
    parts.length === 1 &&
    parts[0] === "provenance" &&
    request.method === "POST"
  ) {
    const limited = await rateLimit(request, env, "provenance-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    let body = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    if (!body || typeof body.symbol !== "string" || !body.result) {
      return jsonResponse(
        { error: "symbol and result required" },
        400,
        headers,
      );
    }
    const ranAt = Number(body.ranAt) || Date.now();
    const key = "provenance:v1:" + body.symbol.toLowerCase() + ":" + ranAt;
    const payload = JSON.stringify({
      schemaVersion: "provenance-v1",
      symbol: body.symbol.toUpperCase(),
      tokenAddress:
        typeof body.tokenAddress === "string"
          ? body.tokenAddress.toLowerCase()
          : "",
      ranAt,
      status: typeof body.status === "string" ? body.status : "UNKNOWN",
      reason: typeof body.reason === "string" ? body.reason : "unknown",
      result: body.result,
    });
    await env.MEME_ALERTS.put(key, payload, {
      expirationTtl: 7 * 24 * 60 * 60,
    });
    return jsonResponse({ ok: true, key }, 200, headers);
  }

  if (
    parts.length === 1 &&
    parts[0] === "provenance" &&
    request.method === "GET"
  ) {
    const symbol = (url.searchParams.get("symbol") || "").toLowerCase();
    const limit = Math.min(Number(url.searchParams.get("limit")) || 20, 200);
    const prefix = symbol ? "provenance:v1:" + symbol + ":" : "provenance:v1:";
    const list = await env.MEME_ALERTS.list({ prefix, limit: limit * 3 });
    const out = [];
    for (const k of list.keys) {
      try {
        const v = await env.MEME_ALERTS.get(k.name);
        if (v) out.push(JSON.parse(v));
      } catch {}
    }
    const seen = new Map();
    for (const e of out) seen.set((e.symbol || "") + ":" + (e.ranAt || 0), e);
    const deduped = [...seen.values()].sort(
      (a, b) => (Number(b.ranAt) || 0) - (Number(a.ranAt) || 0),
    );
    return jsonResponse({ entries: deduped.slice(0, limit) }, 200, headers);
  }

  if (
    parts.length === 1 &&
    parts[0] === "provenance" &&
    request.method === "DELETE"
  ) {
    // Evidence-store wipe guard. The client never calls this route; it
    // exists for operator maintenance only. Fail closed when the admin
    // secret is not configured, and require a matching header otherwise.
    const adminToken = env?.WEAVER_ADMIN_TOKEN;
    if (!adminToken || typeof adminToken !== "string") {
      return jsonResponse(
        {
          error:
            "Provenance deletion disabled (WEAVER_ADMIN_TOKEN not configured)",
        },
        503,
        headers,
      );
    }
    const provided = request.headers.get("x-weaver-admin-token") || "";
    if (!(await secretsMatch(provided, adminToken))) {
      console.warn(
        `[Auth] rejected provenance DELETE from ${clientIp(request)}`,
      );
      return jsonResponse({ error: "Forbidden" }, 403, headers);
    }
    let cursor;
    let deleted = 0;
    do {
      const page = await env.MEME_ALERTS.list({
        prefix: "provenance:v1:",
        cursor,
        limit: 500,
      });
      for (const k of page.keys) {
        await env.MEME_ALERTS.delete(k.name);
        deleted++;
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    return new Response(JSON.stringify({ ok: true, deleted }), {
      headers: { "content-type": "application/json" },
    });
  }

  if (
    parts.length === 1 &&
    parts[0] === "signal" &&
    request.method === "POST"
  ) {
    const limited = await rateLimit(request, env, "signal-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    let body = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    if (!body || !body.signal || typeof body.signal.type !== "string") {
      return new Response(JSON.stringify({ error: "signal required" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    const signal = body.signal;
    const id =
      signal.id ||
      signal.type +
        ":" +
        signal.timestamp +
        ":" +
        Math.random().toString(36).slice(2, 10);
    const key = "signals:v1:" + signal.type + ":" + id;
    await env.MEME_ALERTS.put(key, JSON.stringify(signal), {
      expirationTtl: 60 * 60 * 24 * 7,
    });
    return new Response(JSON.stringify({ ok: true, key }), {
      headers: { "content-type": "application/json" },
    });
  }

  if (
    parts.length === 1 &&
    parts[0] === "signals" &&
    request.method === "GET"
  ) {
    const type = url.searchParams.get("type") || "";
    const since = Number(url.searchParams.get("since")) || 0;
    const limit = Math.min(Number(url.searchParams.get("limit")) || 50, 500);
    const prefix = type ? "signals:v1:" + type + ":" : "signals:v1:";
    const list = await env.MEME_ALERTS.list({ prefix, limit });
    const signals = [];
    for (const k of list.keys) {
      const raw = await env.MEME_ALERTS.get(k.name);
      if (!raw) continue;
      try {
        const sig = JSON.parse(raw);
        if (!sig.timestamp || sig.timestamp < since) continue;
        signals.push(sig);
      } catch {}
    }
    signals.sort((a, b) => b.timestamp - a.timestamp);
    return new Response(JSON.stringify({ signals }), {
      headers: {
        "content-type": "application/json",
        ...headers,
      },
    });
  }

  if (parts.length === 2 && parts[0] === "meme" && parts[1] === "alerts") {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    if (!env || !env.MEME_ALERTS)
      return jsonResponse(
        { error: "Meme alert storage not configured" },
        503,
        headers,
      );
    const since = Number(url.searchParams.get("since")) || 0;
    const until =
      Number(url.searchParams.get("until")) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(1000, Number(url.searchParams.get("limit")) || 500);
    const cursor = url.searchParams.get("cursor") || undefined;
    const result = await env.MEME_ALERTS.list({
      prefix: "weaver:meme:alert:v2:",
      limit,
      cursor,
    });
    const inWindow = [];
    for (const key of result.keys) {
      const keyParts = key.name.split(":");
      const observedAtMs = Number(keyParts[4]);
      if (!Number.isFinite(observedAtMs)) continue;
      if (observedAtMs < since || observedAtMs >= until) continue;
      inWindow.push(key.name);
    }
    const alerts = [];
    for (let i = 0; i < inWindow.length; i += 25) {
      const slice = inWindow.slice(i, i + 25);
      const values = await Promise.all(
        slice.map((name) => env.MEME_ALERTS.get(name)),
      );
      for (const value of values) {
        if (!value) continue;
        try {
          alerts.push(JSON.parse(value));
        } catch {}
      }
    }
    return jsonResponse(
      {
        alerts,
        cursor: result.cursor || null,
        list_complete: result.list_complete,
        scanned: result.keys.length,
        window: { since, until },
      },
      200,
      headers,
    );
  }

  if (parts.length === 2 && parts[0] === "meme" && parts[1] === "alert") {
    if (request.method !== "POST")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const limited = await rateLimit(request, env, "meme-alert-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    const res = await handleMemeAlert(request, env);
    const merged = new Headers(res.headers);
    for (const [k, v] of Object.entries(headers)) merged.set(k, v);
    return new Response(res.body, { status: res.status, headers: merged });
  }

  if (parts.length === 1 && parts[0] === "proxy") {
    if (request.method !== "GET" && request.method !== "POST")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const limited = await rateLimit(request, env, "proxy");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    return relayAllowedProxy(request, url, headers, ctx, env);
  }

  const isGoplusEvm = parts[0] === "goplus" && parts[1] === "evm" && !!parts[2];
  const isGoplusSolana = parts[0] === "goplus" && parts[1] === "solana";
  if (isGoplusEvm || isGoplusSolana) {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const contractAddresses = url.searchParams.get("contract_addresses");
    if (!contractAddresses)
      return jsonResponse(
        { error: "Missing contract_addresses query param" },
        400,
        headers,
      );
    // Validate the address list shape before relaying: comma-separated
    // items, each 4-96 alphanumeric characters (covers 0x-prefixed EVM
    // hex and base58 Solana addresses; rejects junk that would only
    // waste the GoPlus daily budget). Lenient by design — this is a
    // sanity gate, not a chain-specific parser.
    const addressItems = contractAddresses.split(",");
    if (
      addressItems.length > 30 ||
      addressItems.some((s) => !/^[0-9a-zA-Z]{4,96}$/.test(s.trim()))
    ) {
      return jsonResponse(
        { error: "Invalid contract_addresses format" },
        400,
        headers,
      );
    }
    const limited = await rateLimit(request, env, "goplus-get");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    if (isGoplusEvm) {
      const chainId = parts[2];
      if (!ALLOWED_EVM_CHAIN_IDS.has(chainId))
        return jsonResponse(
          { error: `Unsupported chain id: ${chainId}` },
          400,
          headers,
        );
      const upstream = `${GOPLUS_EVM_BASE}/${chainId}?contract_addresses=${encodeURIComponent(contractAddresses)}`;
      return relayGoPlus(upstream, headers, env, ctx);
    }
    const upstream = `${GOPLUS_SOLANA_BASE}?contract_addresses=${encodeURIComponent(contractAddresses)}`;
    return relayGoPlus(upstream, headers, env, ctx);
  }

  // ── Discovery Routes ───────────────────────────────────────

  if (parts.length === 2 && parts[0] === "discovery" && parts[1] === "scan") {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    // Each scan consumes the shared GoPlus daily budget during
    // enrichment, so an unauthenticated trigger must not become a
    // budget-burn vector: per-IP cap plus a global cooldown aligned
    // with the */15 cron (a manual scan closer than 4 min apart adds
    // nothing — cron refreshes the snapshot anyway).
    const limited = await rateLimit(request, env, "discovery-scan");
    if (limited) return tooManyRequests(headers, limited.retryAfter);
    try {
      const lastTrigger =
        Number(await env.MEME_ALERTS.get("discovery:scan:last-trigger")) || 0;
      if (Date.now() - lastTrigger < 4 * 60 * 1000) {
        return jsonResponse(
          {
            error: "Scan cooldown active — cron refreshes the snapshot every 15 minutes",
            code: "SCAN_COOLDOWN",
            retryable: true,
          },
          429,
          { ...headers, "Retry-After": "240" },
        );
      }
      ctx.waitUntil(
        env.MEME_ALERTS
          .put("discovery:scan:last-trigger", String(Date.now()))
          .catch(() => {}),
      );
    } catch {
      // KV unavailable — fail open (scan proceeds; budget still enforced)
    }
    ctx.waitUntil(runDiscoveryScan(env));
    return jsonResponse(
      {
        ok: true,
        message:
          "Scan triggered in background. Check /discovery/health in 5 seconds.",
      },
      200,
      headers,
    );
  }

  if (
    parts.length === 2 &&
    parts[0] === "discovery" &&
    parts[1] === "snapshot"
  ) {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const snapshot = await env.MEME_ALERTS.get(DISCOVERY_KV_KEY);
    if (!snapshot) {
      return jsonResponse(
        { error: "No snapshot available yet. Wait for the next cron run." },
        404,
        headers,
      );
    }
    return new Response(snapshot, {
      status: 200,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }

  if (parts.length === 2 && parts[0] === "discovery" && parts[1] === "health") {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const budgets = {};
    for (const provider of Object.keys(DAILY_BUDGETS)) {
      const key = budgetKey(provider);
      const used = Number(await env.MEME_ALERTS.get(key)) || 0;
      budgets[provider] = {
        used,
        limit: DAILY_BUDGETS[provider],
        remaining: Math.max(0, DAILY_BUDGETS[provider] - used),
      };
    }
    const snapshot = await env.MEME_ALERTS.get(DISCOVERY_KV_KEY);
    let snapshotMeta = null;
    if (snapshot) {
      try {
        const parsed = JSON.parse(snapshot);
        snapshotMeta = parsed._meta || null;
      } catch {}
    }
    // Meme alert funnel stats — alert keys are timestamp-first
    // (weaver:meme:alert:v2:<observedAtMs>:<chain>:<address>), so the
    // key listing alone yields both volume and recency.
    let memeFunnel = null;
    try {
      const DAY_MS = 24 * 60 * 60 * 1000;
      const cutoff = Date.now() - DAY_MS;
      let cursor;
      let latestObservedAtMs = 0;
      let alertsLast24h = 0;
      let alertKeys = 0;
      let listComplete = false;
      while (!listComplete && alertKeys < 5000) {
        const page = await env.MEME_ALERTS.list({
          prefix: "weaver:meme:alert:v2:",
          cursor,
          limit: 1000,
        });
        for (const k of page.keys) {
          alertKeys++;
          const m = k.name.match(/^weaver:meme:alert:v2:(\d+):/);
          if (m) {
            const ts = Number(m[1]);
            if (ts > latestObservedAtMs) latestObservedAtMs = ts;
            if (ts >= cutoff) alertsLast24h++;
          }
        }
        listComplete = page.list_complete;
        cursor = page.cursor;
      }
      memeFunnel = {
        alertKeys,
        alertsLast24h,
        latestObservedAtMs: latestObservedAtMs || null,
        latestObservedAtIso: latestObservedAtMs
          ? new Date(latestObservedAtMs).toISOString()
          : null,
        listComplete,
      };
    } catch (e) {
      memeFunnel = { error: e.message };
    }
    return jsonResponse(
      {
        ok: true,
        now: new Date().toISOString(),
        budgets,
        snapshot: snapshotMeta ? "available" : "empty",
        snapshotMeta,
        memeFunnel,
      },
      200,
      headers,
    );
  }

  // ── D1 Snapshot Query Route ───────────────────────────────
  if (parts.length === 2 && parts[0] === "snapshot" && parts[1] === "query") {
    if (request.method !== "GET")
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    const chain = url.searchParams.get("chain") || "";
    const address = url.searchParams.get("address") || "";
    const atStr = url.searchParams.get("at") || "";
    const at = Number(atStr);

    if (!chain || !address || !Number.isFinite(at)) {
      return jsonResponse(
        { error: "Missing chain, address, or at params" },
        400,
        headers,
      );
    }

    try {
      // Look for a snapshot within ±15 minutes (900,000 ms) of the requested time
      const tolerance = 15 * 60 * 1000;
      const minTime = at - tolerance;
      const maxTime = at + tolerance;

      const result = await env.weaver_snapshots
        .prepare(
          `SELECT chain, address, price_usd, liquidity_usd, observed_at, source
           FROM price_snapshots
           WHERE chain = ? AND address = ?
             AND observed_at >= ? AND observed_at <= ?
           ORDER BY ABS(observed_at - ?) ASC
           LIMIT 1`,
        )
        .bind(chain, address, minTime, maxTime, at)
        .first();

      if (!result) {
        return jsonResponse(
          { ok: false, reason: "no-snapshot-near-timestamp" },
          404,
          headers,
        );
      }

      return jsonResponse({ ok: true, snapshot: result }, 200, headers);
    } catch (e) {
      console.error("[Snapshot Query] Failed:", e.message);
      return jsonResponse({ error: "Snapshot query failed" }, 500, headers);
    }
  }

  // ── Solana Funding Sources (via Helius RPC fallback) ──
  if (
    parts.length === 2 &&
    parts[0] === "solana" &&
    parts[1] === "funding-sources"
  ) {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    }
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return jsonResponse({ error: "Invalid JSON body" }, 400, headers);
    }
    const addresses =
      body && Array.isArray(body.addresses) ? body.addresses : [];
    if (addresses.length === 0) {
      return jsonResponse({ error: "Missing addresses array" }, 400, headers);
    }
    if (addresses.length > 50) {
      return jsonResponse(
        { error: "Max 50 addresses per batch" },
        400,
        headers,
      );
    }
    const allValid = addresses.every(
      (a) => typeof a === "string" && SOLANA_ADDRESS_PATTERN.test(a),
    );
    if (!allValid) {
      return jsonResponse(
        { error: "addresses must be base58 Solana addresses" },
        400,
        headers,
      );
    }
    if (
      !env ||
      typeof env.HELIUS_KEY !== "string" ||
      !env.HELIUS_KEY
    ) {
      return jsonResponse(
        { error: "Helius not configured on this Worker (set HELIUS_KEY)" },
        503,
        headers,
      );
    }
    const limited = await rateLimit(request, env, "solana-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);

    const hasBudget = await checkAndIncrementBudget(env, "helius");
    if (!hasBudget) {
      return jsonResponse(
        { error: "Helius daily budget exhausted" },
        429,
        headers,
      );
    }

    const heliusUrl = `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_KEY}`;

    try {
      const fundingResults = [];
      for (const addr of addresses) {
        const sigResp = await fetch(heliusUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: "1",
            method: "getSignaturesForAddress",
            params: [addr, { limit: 1, sortOrder: "asc" }],
          }),
        });
        const sigData = await sigResp.json();
        const signatures = sigData.result || [];
        if (signatures.length === 0) continue;

        const firstSig = signatures[0].signature;
        const txResp = await fetch(heliusUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: firstSig,
            method: "getTransaction",
            params: [
              firstSig,
              { maxSupportedTransactionVersion: 0, encoding: "jsonParsed" },
            ],
          }),
        });
        const txData = await txResp.json();
        const tx = txData.result;
        if (!tx || !tx.transaction) continue;

        const feePayer = tx.transaction.message.accountKeys.find(
          (k) => k.signer,
        )?.pubkey;
        if (feePayer) {
          fundingResults.push({
            address: addr,
            funded_by: feePayer,
            tx_hash: firstSig,
            block_time: tx.blockTime || null,
          });
        }
      }

      return jsonResponse({ ok: true, data: fundingResults }, 200, headers);
    } catch (e) {
      console.error("[Helius Funding] Fetch failed:", e.message);
      return jsonResponse(
        { error: "Helius upstream unavailable" },
        502,
        headers,
      );
    }
  }

  // ── Solana Trade History (via Helius RPC) ──
  if (parts.length === 2 && parts[0] === "solana" && parts[1] === "trades") {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405, headers);
    }
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return jsonResponse({ error: "Invalid JSON body" }, 400, headers);
    }
    const wallet = body && typeof body.wallet === "string" ? body.wallet : "";
    const tokenMint =
      body && typeof body.tokenMint === "string" ? body.tokenMint : "";

    if (!wallet || !tokenMint) {
      return jsonResponse(
        { error: "Missing wallet or tokenMint" },
        400,
        headers,
      );
    }
    if (
      !SOLANA_ADDRESS_PATTERN.test(wallet) ||
      !SOLANA_ADDRESS_PATTERN.test(tokenMint)
    ) {
      return jsonResponse(
        { error: "wallet and tokenMint must be base58 Solana addresses" },
        400,
        headers,
      );
    }
    if (
      !env ||
      typeof env.HELIUS_KEY !== "string" ||
      !env.HELIUS_KEY
    ) {
      return jsonResponse(
        { error: "Helius not configured on this Worker (set HELIUS_KEY)" },
        503,
        headers,
      );
    }
    const limited = await rateLimit(request, env, "solana-post");
    if (limited) return tooManyRequests(headers, limited.retryAfter);

    const hasBudget = await checkAndIncrementBudget(env, "helius");
    if (!hasBudget) {
      return jsonResponse(
        { error: "Helius daily budget exhausted" },
        429,
        headers,
      );
    }

    const heliusUrl = `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_KEY}`;

    try {
      const sigResp = await fetch(heliusUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "1",
          method: "getSignaturesForAddress",
          params: [wallet, { limit: 20 }],
        }),
      });
      const sigData = await sigResp.json();
      const signatures = sigData.result || [];

      if (signatures.length === 0) {
        return jsonResponse({ ok: true, trades: [] }, 200, headers);
      }

      const trades = [];
      const fetchPromises = signatures.map((sig) =>
        fetch(heliusUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: sig.signature,
            method: "getTransaction",
            params: [
              sig.signature,
              { maxSupportedTransactionVersion: 0, encoding: "jsonParsed" },
            ],
          }),
        }).then((res) => res.json()),
      );

      const txResults = await Promise.all(fetchPromises);

      for (const tx of txResults) {
        if (!tx.result || !tx.result.meta) continue;

        const { meta, blockTime } = tx.result;
        const preBalances = meta.preTokenBalances || [];
        const postBalances = meta.postTokenBalances || [];

        const pre = preBalances.find(
          (b) => b.mint === tokenMint && b.owner === wallet,
        );
        const post = postBalances.find(
          (b) => b.mint === tokenMint && b.owner === wallet,
        );

        const preAmt = pre ? Number(pre.uiTokenAmount.uiAmount) : 0;
        const postAmt = post ? Number(post.uiTokenAmount.uiAmount) : 0;

        if (preAmt !== postAmt) {
          const diff = postAmt - preAmt;
          trades.push({
            side: diff > 0 ? "in" : "out",
            amount: Math.abs(diff),
            at: (blockTime || Date.now() / 1000) * 1000,
            txHash: tx.result.transaction.signatures[0],
          });
        }
      }

      return jsonResponse({ ok: true, trades }, 200, headers);
    } catch (e) {
      console.error("[Helius Trades] Fetch failed:", e.message);
      return jsonResponse(
        { error: "Helius upstream unavailable" },
        502,
        headers,
      );
    }
  }

  return jsonResponse({ error: "Not found" }, 404, headers);
}

export { handleRequest, fetchWithCoalesce };

export default {
  fetch: (request, env, ctx) => handleRequest(request, env, ctx),
  scheduled: (event, env, ctx) => {
    ctx.waitUntil(
      runDiscoveryScan(env).then((r) => {
        if (r && r.ok) {
          console.log(`[Cron] discovery ok — ${r.tokenCount} tokens`);
        } else {
          console.error("[Cron] discovery FAILED:", r && r.error);
        }
      }),
    );
  },
};

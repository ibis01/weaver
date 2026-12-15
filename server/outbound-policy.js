// ===============================================================
//      Centralized Outbound Request Policy (WP-01S / S1)
// ===============================================================
// Single decision point for every outbound HTTP request made by the
// self-hosted proxy (proxy-server.js). Nothing else in the server may
// construct an upstream request: the /proxy route calls
// evaluateOutboundDestination() for the initial URL AND for every
// redirect Location, and passes the returned pinned addresses into
// makePinnedAgent() so the HTTP client cannot re-resolve DNS to an
// unauthorized address (DNS-rebinding TOCTOU backstop).
//
// Design rules (WP-01S S1):
//   - Closed provider registry: only explicitly approved provider
//     destinations are allowed. No user-supplied URLs beyond choosing
//     among registered providers.
//   - All decisions are made on parsed URL components (WHATWG URL),
//     never on substring matching.
//   - HTTPS is required for external providers.
//   - Embedded URL credentials are rejected before any connection
//     (axios converts URL userinfo into a Basic Authorization header,
//     so accepting userinfo would leak credentials upstream).
//   - Unauthorized ports are rejected (443 only; WHATWG URL normalizes
//     the default port away, so '' and '443' are the accepted values).
//   - Private, loopback, link-local, reserved, multicast and
//     cloud-metadata destinations are rejected — including alternate
//     IPv4/IPv6 textual representations (long-form loopback
//     0:0:0:0:0:0:0:1, compressed 0::1, IPv4-mapped long form
//     0:0:0:0:0:ffff:127.0.0.1, 6to4/NAT64 embedded IPv4, etc.).
//   - DNS is resolved once, every returned record must be public, and
//     the connection is pinned to those records via makePinnedAgent().
//   - Timeouts and response-size limits are defined here and applied
//     by buildUpstreamRequest().
//   - Every failure mode fails CLOSED: unknown protocol, parse
//     failure, resolution failure, empty record set, any private
//     record, unparseable address, registry miss.
// ===============================================================

const dnsPromises = require("dns").promises;
const net = require("net");
const http = require("http");
const https = require("https");

// ── Policy constants ───────────────────────────────────────────

const MAX_REDIRECTS = 5;
const UPSTREAM_TIMEOUT_MS = 10000;
// Hard wall-clock deadline for a single upstream request. axios's
// `timeout` is a socket inactivity timeout; a slow-drip response body
// can outlast it. The AbortSignal hard deadline bounds the total
// request lifetime regardless of socket activity.
const UPSTREAM_HARD_DEADLINE_MS = 15000;
const MAX_RESPONSE_BYTES = 1048576; // 1 MiB

// Closed provider registry. Preserves the exact destination set the
// proxy served before WP-01S (ALLOWED_DOMAINS, subdomains included);
// no provider was added or removed.
const PROVIDER_REGISTRY = Object.freeze({
  "api.coingecko.com": { name: "CoinGecko" },
  "api.binance.com": { name: "Binance" },
  "api.alternative.me": { name: "Alternative.me (Fear & Greed)" },
  "eth.blockscout.com": { name: "Blockscout (Ethereum)" },
  "api.mainnet-beta.solana.com": { name: "Solana RPC" },
  "api.bscscan.com": { name: "BscScan" },
  "api.polygonscan.com": { name: "PolygonScan" },
  "api.arbiscan.io": { name: "Arbiscan" },
  "api.snowtrace.io": { name: "Snowtrace" },
  "mempool.space": { name: "Mempool.space" },
  "api.gopluslabs.io": { name: "GoPlus" },
  "api.dexscreener.com": { name: "DexScreener" },
  "api.solscan.io": { name: "Solscan" },
  "api.etherscan.io": { name: "Etherscan" },
});

// ── Typed policy violation ─────────────────────────────────────

// Reason codes. HTTP status mapping lives in proxy-server.js and is
// the single place that turns a policy reason into a response.
const REASONS = Object.freeze({
  MISSING_URL: "MISSING_URL",
  INVALID_URL: "INVALID_URL",
  PROTOCOL_NOT_PERMITTED: "PROTOCOL_NOT_PERMITTED",
  EMBEDDED_CREDENTIALS: "EMBEDDED_CREDENTIALS",
  PORT_NOT_PERMITTED: "PORT_NOT_PERMITTED",
  DOMAIN_NOT_PERMITTED: "DOMAIN_NOT_PERMITTED",
  PRIVATE_ADDRESS: "PRIVATE_ADDRESS",
  UNRESOLVED: "UNRESOLVED",
  DNS_RESOLUTION_FAILED: "DNS_RESOLUTION_FAILED",
});

class OutboundPolicyError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = "OutboundPolicyError";
    this.reason = reason;
  }
}

// ── IPv4 classification ────────────────────────────────────────

function ipv4ToNumber(ip) {
  return ip.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);
}

const PRIVATE_IPV4_RANGES = Object.freeze([
  ["0.0.0.0", "0.255.255.255"], // "this network" (RFC 791)
  ["10.0.0.0", "10.255.255.255"], // private (RFC 1918)
  ["100.64.0.0", "100.127.255.255"], // CGNAT shared address space (RFC 6598)
  ["127.0.0.0", "127.255.255.255"], // loopback (RFC 1122)
  ["169.254.0.0", "169.254.255.255"], // link-local (RFC 3927) + cloud metadata
  ["172.16.0.0", "172.31.255.255"], // private (RFC 1918)
  ["192.0.0.0", "192.0.0.255"], // IETF protocol assignments (RFC 6890)
  ["192.0.2.0", "192.0.2.255"], // TEST-NET-1 documentation (RFC 5737)
  ["192.88.99.0", "192.88.99.255"], // deprecated 6to4 relay anycast (RFC 7526)
  ["192.168.0.0", "192.168.255.255"], // private (RFC 1918)
  ["198.18.0.0", "198.19.255.255"], // benchmarking (RFC 2544)
  ["198.51.100.0", "198.51.100.255"], // TEST-NET-2 documentation (RFC 5737)
  ["203.0.113.0", "203.0.113.255"], // TEST-NET-3 documentation (RFC 5737)
  ["224.0.0.0", "255.255.255.255"], // multicast (RFC 1112) + reserved + broadcast
]);

function isPrivateIPv4(address) {
  const n = ipv4ToNumber(address);
  return PRIVATE_IPV4_RANGES.some(
    ([a, b]) => n >= ipv4ToNumber(a) && n <= ipv4ToNumber(b),
  );
}

function isPrivateIPv4Number(n) {
  const str = [
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  ].join(".");
  return isPrivateIPv4(str);
}

// ── IPv6 classification (all textual representations) ──────────

// Expand any IPv6 textual form (compressed "::", long form,
// IPv4-embedded dotted-quad tail) into 8 numeric hextets.
// Returns null for input net.isIPv6 would never accept.
function expandIPv6(value) {
  let v = String(value).toLowerCase().replace(/^\[|\]$/g, "");

  // IPv4-embedded tail: a:b:c:d:e:f:1.2.3.4 -> a:b:c:d:e:f:1:2
  const dotted = v.match(/^(.*):(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = dotted[2].split(".").map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p > 255))
      return null;
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    v = `${dotted[1]}:${hi}:${lo}`;
  }

  const halves = v.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - left.length - right.length;
  if (fill < 0) return null;
  if (halves.length === 1 && fill !== 0) return null;
  const groups = [...left, ...Array(fill).fill("0"), ...right].map((h) =>
    /^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : null,
  );
  if (groups.some((g) => g === null)) return null;
  return groups;
}

function isPrivateIPv6(groups) {
  const h0 = groups[0];
  const h1 = groups[1];
  const h2 = groups[2];
  const h3 = groups[3];
  const embedded = (((groups[6] << 16) >>> 0) | groups[7]) >>> 0;

  // ::/128 unspecified
  if (groups.every((g) => g === 0)) return true;
  // ::1/128 loopback (any textual form: 0:0:0:0:0:0:0:1, 0::1, ::1)
  if (groups[7] === 1 && groups.slice(0, 7).every((g) => g === 0)) return true;
  // ::ffff:0:0/96 IPv4-mapped — classify the embedded IPv4 address.
  // Covers ::ffff:127.0.0.1 AND long form 0:0:0:0:0:ffff:127.0.0.1
  // AND hex form ::ffff:7f00:1.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff)
    return isPrivateIPv4Number(embedded);
  // ::/96 IPv4-compatible (deprecated, RFC 4291) — treat as reserved.
  if (groups.slice(0, 6).every((g) => g === 0)) return true;
  // 64:ff9b::/96 NAT64 — classify the embedded IPv4 address.
  if (h0 === 0x64 && h1 === 0xff9b && groups.slice(2, 6).every((g) => g === 0))
    return isPrivateIPv4Number(embedded);
  // fc00::/7 unique local addresses (fc00:: through fdff::)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if (h0 >= 0xfe80 && h0 <= 0xfebf) return true;
  // ff00::/8 multicast
  if ((h0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation (RFC 3849)
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  // 3fff::/20 documentation (RFC 9637) — first 20 bits fixed:
  // h0 = 0x3fff plus the top 4 bits of h1 zero.
  if (h0 === 0x3fff && h1 >>> 12 === 0) return true;
  // 2001:10::/28 ORCHID (RFC 4843)
  if (h0 === 0x2001 && (h1 & 0xfff0) === 0x0010) return true;
  // 2001::/32 Teredo (RFC 4380) — reserved for this policy
  if (h0 === 0x2001 && h1 === 0x0000) return true;
  // 2002::/16 6to4 — classify the embedded IPv4 address
  // (2002:7f00:1:: embeds 127.0.0.1).
  if (h0 === 0x2002)
    return isPrivateIPv4Number((((h1 << 16) >>> 0) | h2) >>> 0);
  // 100::/64 discard-only (RFC 6666)
  if (h0 === 0x100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  return false;
}

// ── Public classification entry point ──────────────────────────

// True when the address is loopback, private, link-local, reserved,
// multicast, documentation or otherwise NOT a public routable
// destination. Non-IP strings and unparseable addresses are treated
// as private (fail closed).
function isPrivateAddress(address) {
  const value = String(address)
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (net.isIPv4(value)) return isPrivateIPv4(value);
  if (net.isIPv6(value)) {
    const groups = expandIPv6(value);
    return groups ? isPrivateIPv6(groups) : true;
  }
  return true;
}

// ── Destination evaluation (the single decision point) ─────────

function matchRegistry(hostname) {
  for (const domain of Object.keys(PROVIDER_REGISTRY)) {
    if (hostname === domain || hostname.endsWith(`.${domain}`))
      return domain;
  }
  return null;
}

// Resolves `hostname` and returns the public address records the
// connection must be pinned to. Injection point for tests; the
// default implementation uses the OS resolver.
function defaultResolve(hostname) {
  return dnsPromises.lookup(hostname, { all: true, verbatim: true });
}

async function resolveDestinationAddresses(hostname, resolve) {
  // IP literals never reach here in production (the registry rejects
  // them), but fail closed if one ever does.
  if (net.isIP(hostname)) {
    if (isPrivateAddress(hostname))
      throw new OutboundPolicyError(
        REASONS.PRIVATE_ADDRESS,
        "Private IP not allowed",
      );
    return [{ address: hostname, family: net.isIPv6(hostname) ? 6 : 4 }];
  }

  let records;
  try {
    records = await resolve(hostname);
  } catch (error) {
    throw new OutboundPolicyError(
      REASONS.DNS_RESOLUTION_FAILED,
      `DNS resolution failed for ${hostname}: ${error.message}`,
    );
  }
  if (!Array.isArray(records) || records.length === 0)
    throw new OutboundPolicyError(
      REASONS.UNRESOLVED,
      "Private or unresolved address not allowed",
    );
  // Every record must be public — a single private record rejects the
  // destination (fail closed; also defeats round-robin private/public
  // DNS answers).
  for (const record of records) {
    if (isPrivateAddress(record.address))
      throw new OutboundPolicyError(
        REASONS.PRIVATE_ADDRESS,
        "Private or unresolved address not allowed",
      );
  }
  return records;
}

// THE single entry point. Evaluates an outbound destination URL and,
// when allowed, returns the parsed URL plus the DNS-pinned public
// addresses. Throws OutboundPolicyError on any policy violation or
// uncertainty (fail closed). Never performs the request itself.
async function evaluateOutboundDestination(urlString, options = {}) {
  const resolve = options.resolve || defaultResolve;

  if (!urlString || typeof urlString !== "string")
    throw new OutboundPolicyError(REASONS.MISSING_URL, "Missing URL");

  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new OutboundPolicyError(REASONS.INVALID_URL, "Invalid URL format");
  }

  // HTTPS required for external providers. WHATWG URL keeps the
  // protocol in lowercase.
  if (url.protocol !== "https:")
    throw new OutboundPolicyError(
      REASONS.PROTOCOL_NOT_PERMITTED,
      "Only HTTPS is allowed for external providers",
    );

  // Embedded credentials are rejected before any connection. axios
  // turns URL userinfo into a Basic Authorization header, so letting
  // userinfo through would forward credentials to the upstream.
  if (url.username || url.password)
    throw new OutboundPolicyError(
      REASONS.EMBEDDED_CREDENTIALS,
      "Embedded URL credentials are not permitted",
    );

  // Ports: the WHATWG URL parser normalizes the scheme default away,
  // so '' is 443; an explicit '443' is accepted, anything else is not.
  if (url.port !== "" && url.port !== "443")
    throw new OutboundPolicyError(
      REASONS.PORT_NOT_PERMITTED,
      `Port "${url.port}" is not permitted`,
    );

  const hostname = url.hostname.toLowerCase();
  const provider = matchRegistry(hostname);
  if (!provider)
    throw new OutboundPolicyError(
      REASONS.DOMAIN_NOT_PERMITTED,
      `Domain "${hostname}" is not permitted`,
    );

  const addresses = await resolveDestinationAddresses(hostname, resolve);

  return { url, provider, addresses };
}

// ── DNS-pinned HTTP agent ──────────────────────────────────────

// Returns an agent whose connection layer can ONLY reach the records
// returned by the policy evaluation. The custom lookup ignores the
// hostname it is handed — the HTTP client has no path to re-resolve
// DNS to a different (potentially private) address between policy
// evaluation and connection (DNS rebinding TOCTOU backstop).
function makePinnedAgent(url, addresses) {
  const Agent = url.protocol === "https:" ? https.Agent : http.Agent;
  const selected = addresses[0];
  return new Agent({
    keepAlive: false,
    lookup: (_host, options, callback) => {
      // Node 22 may request all addresses for autoSelectFamily. Honor
      // that callback contract while still returning only the
      // DNS-pinned address.
      if (options?.all) return callback(null, [selected]);
      return callback(null, selected.address, selected.family);
    },
  });
}

// ── Upstream request construction ──────────────────────────────

// Builds the axios request for an evaluated destination. Every bound
// (timeout, hard deadline, response size, no redirects, pinned DNS)
// comes from this module so tests can assert the wire policy without
// network access.
function buildUpstreamRequest(evaluated) {
  const agent = makePinnedAgent(evaluated.url, evaluated.addresses);
  return {
    method: "GET",
    url: evaluated.url.href,
    headers: {
      "User-Agent": "Weaver/1.0",
      Accept: "application/json, application/xml, text/*;q=0.9",
    },
    timeout: UPSTREAM_TIMEOUT_MS,
    signal: AbortSignal.timeout(UPSTREAM_HARD_DEADLINE_MS),
    maxRedirects: 0,
    validateStatus: (status) =>
      status < 400 || [301, 302, 307, 308].includes(status),
    responseType: "text",
    maxContentLength: MAX_RESPONSE_BYTES,
    maxBodyLength: MAX_RESPONSE_BYTES,
    httpAgent: evaluated.url.protocol === "http:" ? agent : undefined,
    httpsAgent: evaluated.url.protocol === "https:" ? agent : undefined,
  };
}

module.exports = {
  REASONS,
  OutboundPolicyError,
  PROVIDER_REGISTRY,
  MAX_REDIRECTS,
  UPSTREAM_TIMEOUT_MS,
  UPSTREAM_HARD_DEADLINE_MS,
  MAX_RESPONSE_BYTES,
  isPrivateAddress,
  expandIPv6,
  isPrivateIPv4,
  matchRegistry,
  evaluateOutboundDestination,
  resolveDestinationAddresses,
  makePinnedAgent,
  buildUpstreamRequest,
  defaultResolve,
};

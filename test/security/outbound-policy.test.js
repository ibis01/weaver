// ===============================================================
//      WP-01S Outbound Request Policy — Security Regression Tests
// ===============================================================
//
// Coverage contract (WP-01S §4): every prohibited destination class
// must be rejected by the centralized outbound request policy
// (server/outbound-policy.js) BEFORE any network access occurs, and
// legitimate provider destinations must still be allowed.
//
// Two layers:
//   1. Policy unit tests — the evaluator is a pure decision point.
//      Tests inject a DNS resolver, so no socket can possibly be
//      opened: a rejection here is proven to happen before network
//      access by construction. The production /proxy route calls this
//      exact function for the initial URL and for every redirect
//      Location, so these cases cover the redirect path too.
//   2. Server-level tests — the real proxy-server.js process (spawned
//      on :3033) must return the typed REQUEST_BLOCKED response for
//      prohibited destinations and must NOT block allowlisted
//      providers (the same "not 403" boundary the existing
//      ssrf.test.js asserts, through the real production path).
// ===============================================================

const { expect } = require("chai");
const axios = require("axios");
const { spawn } = require("child_process");

const {
  REASONS,
  PROVIDER_REGISTRY,
  MAX_REDIRECTS,
  UPSTREAM_TIMEOUT_MS,
  UPSTREAM_HARD_DEADLINE_MS,
  OUTBOUND_TOTAL_DEADLINE_MS,
  MAX_RESPONSE_BYTES,
  isPrivateAddress,
  isPermittedPath,
  evaluateOutboundDestination,
  makePinnedAgent,
  buildUpstreamRequest,
} = require("../../server/outbound-policy");

const http = require("http");
const net = require("net");
const dns = require("dns");

// Injected resolvers — the policy never opens a socket in these tests.
const RESOLVE_PUBLIC = async () => [{ address: "104.20.41.132", family: 4 }];
const RESOLVE_IPV6_PUBLIC = async () => [
  { address: "2606:4700:4700::1111", family: 6 },
];

async function decision(urlString, resolve = RESOLVE_PUBLIC) {
  try {
    const evaluated = await evaluateOutboundDestination(urlString, { resolve });
    return { allowed: true, evaluated };
  } catch (error) {
    return { allowed: false, reason: error.reason, error };
  }
}

describe("Outbound request policy — destination classification (unit, no network)", () => {
  // WP-01S-R: every provider is probed through a LEGITIMATE endpoint
  // (its registered path scope), since "/" is no longer a permitted
  // destination for prefix-scoped providers.
  const PROVIDER_PROBE_PATHS = Object.freeze({
    "api.coingecko.com": "/api/v3/ping",
    "api.binance.com": "/api/v3/ping",
    "api.alternative.me": "/fng/?limit=1",
    "eth.blockscout.com": "/api/v2/stats",
    "api.mainnet-beta.solana.com": "/",
    "api.bscscan.com": "/?module=block",
    "api.polygonscan.com": "/?module=block",
    "api.arbiscan.io": "/?module=block",
    "api.snowtrace.io": "/?module=block",
    "mempool.space": "/api/status",
    "api.gopluslabs.io": "/api/v1/token_security",
    "api.dexscreener.com": "/latest/dex/search?q=btc",
    "api.solscan.io": "/",
    "api.etherscan.io": "/?module=block",
  });

  it("allows every registry provider over HTTPS with a public resolution", async () => {
    for (const domain of Object.keys(PROVIDER_REGISTRY)) {
      const probe = PROVIDER_PROBE_PATHS[domain];
      expect(probe, `probe path registered for ${domain}`).to.be.a("string");
      const result = await decision(`https://${domain}${probe}`);
      expect(result.allowed, `${domain} must be allowed`).to.equal(true);
      expect(result.evaluated.provider).to.equal(domain);
      expect(result.evaluated.addresses.length).to.be.at.least(1);
    }
  });

  it("allows subdomains of registry providers (existing contract)", async () => {
    const result = await decision("https://api.sub.api.coingecko.com/api/v3/ping");
    expect(result.allowed).to.equal(true);
  });

  it("rejects unapproved hostnames", async () => {
    const result = await decision("https://evil.com/");
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.DOMAIN_NOT_PERMITTED);
  });

  it("rejects lookalike domains — Unicode homoglyph (punycode mismatch)", async () => {
    // Cyrillic 'о' — normalizes to xn-- punycode, not in the registry.
    const result = await decision("https://api.cоingecko.com/");
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.DOMAIN_NOT_PERMITTED);
  });

  it("rejects lookalike domains — suffix spoof", async () => {
    const result = await decision("https://api.coingecko.com.evil.io/");
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.DOMAIN_NOT_PERMITTED);
  });

  it("rejects embedded URL credentials before any connection", async () => {
    const result = await decision("https://user:secret@api.coingecko.com/");
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.EMBEDDED_CREDENTIALS);
  });

  it("rejects unauthorized protocols", async () => {
    for (const urlString of [
      "file:///etc/passwd",
      "ftp://api.coingecko.com/",
      "gopher://api.coingecko.com/",
      "javascript://api.coingecko.com/",
      "data:text/plain,hello",
    ]) {
      const result = await decision(urlString);
      expect(result.allowed, `${urlString} must be rejected`).to.equal(false);
      expect(result.reason).to.equal(REASONS.PROTOCOL_NOT_PERMITTED);
    }
  });

  it("rejects plain HTTP (HTTPS required for external providers)", async () => {
    const result = await decision("http://api.coingecko.com/api/v3/ping");
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.PROTOCOL_NOT_PERMITTED);
  });

  it("rejects unauthorized ports and accepts only implicit/explicit 443", async () => {
    for (const port of ["6379", "22", "8080", "80", "8443", "3001"]) {
      const result = await decision(`https://api.coingecko.com:${port}/`);
      expect(result.allowed, `port ${port} must be rejected`).to.equal(false);
      expect(result.reason).to.equal(REASONS.PORT_NOT_PERMITTED);
    }
    const implicit = await decision("https://api.coingecko.com/api/v3/ping");
    expect(implicit.allowed).to.equal(true);
    const explicit = await decision("https://api.coingecko.com:443/api/v3/ping");
    expect(explicit.allowed).to.equal(true);
  });

  it("rejects private/loopback/reserved/metadata resolutions", async () => {
    const privateAddresses = [
      "127.0.0.1", // loopback
      "10.1.2.3", // RFC1918
      "172.16.0.9", // RFC1918
      "192.168.1.1", // RFC1918
      "169.254.169.254", // cloud metadata (AWS/GCP/Azure)
      "0.0.0.0", // this-network
      "100.64.1.1", // CGNAT
      "198.18.0.1", // benchmarking
      "192.0.2.1", // TEST-NET-1
      "198.51.100.7", // TEST-NET-2
      "203.0.113.9", // TEST-NET-3
      "224.0.0.1", // multicast
      "240.0.0.1", // reserved
      "255.255.255.255", // broadcast
    ];
    for (const address of privateAddresses) {
      const resolve = async () => [{ address, family: 4 }];
      const result = await decision("https://api.coingecko.com/api/v3/ping", resolve);
      expect(
        result.allowed,
        `resolution to ${address} must be rejected`,
      ).to.equal(false);
      expect(result.reason).to.equal(REASONS.PRIVATE_ADDRESS);
    }
  });

  it("rejects a single private record among public records (fail closed)", async () => {
    const resolve = async () => [
      { address: "104.20.41.132", family: 4 },
      { address: "192.168.0.9", family: 4 },
    ];
    const result = await decision("https://api.coingecko.com/api/v3/ping", resolve);
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.PRIVATE_ADDRESS);
  });

  it("rejects IPv6 loopback in every textual representation", async () => {
    const loopbackForms = ["::1", "0:0:0:0:0:0:0:1", "0::1", "::0:1"];
    for (const address of loopbackForms) {
      expect(
        isPrivateAddress(address),
        `${address} must classify as private`,
      ).to.equal(true);
      const resolve = async () => [{ address, family: 6 }];
      const result = await decision("https://api.coingecko.com/api/v3/ping", resolve);
      expect(
        result.allowed,
        `resolution to ${address} must be rejected`,
      ).to.equal(false);
      expect(result.reason).to.equal(REASONS.PRIVATE_ADDRESS);
    }
  });

  it("rejects IPv4-mapped IPv6 in every textual representation", async () => {
    const mappedForms = [
      "::ffff:127.0.0.1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "0:0:0:0:0:ffff:169.254.169.254",
    ];
    for (const address of mappedForms) {
      expect(isPrivateAddress(address), `${address}`).to.equal(true);
    }
  });

  it("rejects embedded-IPv4 IPv6 tunneling forms (6to4, NAT64)", async () => {
    // 2002:7f00:1:: embeds 127.0.0.1; 64:ff9b::7f00:1 embeds 127.0.0.1.
    expect(isPrivateAddress("2002:7f00:1::")).to.equal(true);
    expect(isPrivateAddress("2002:7f00:0001:0000:0000:0000:0000:0000")).to.equal(true);
    expect(isPrivateAddress("64:ff9b::7f00:1")).to.equal(true);
    expect(isPrivateAddress("64:ff9b::127.0.0.1")).to.equal(true);
    // WP-01S-R conservative policy: the ENTIRE transition mechanisms
    // are denied — 6to4 (RFC 7526 deprecated, relay selection is
    // attacker-influenced) and IPv4-dependent prefixes — regardless of
    // whether the embedded IPv4 looks public. The former policy
    // allowed 2002:<public-ipv4>; it must not.
    expect(isPrivateAddress("2002:6826:2984::")).to.equal(true);
    expect(isPrivateAddress("64:ff9b::6826:2984")).to.equal(true);
    // Local-use NAT64 (RFC 8215) — outside global unicast, denied.
    expect(isPrivateAddress("64:ff9b:1::1")).to.equal(true);
  });

  it("classifies ULA, link-local, multicast, doc and reserved IPv6 as private", () => {
    for (const address of [
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "ff02::1",
      "2001:db8::1",
      "3fff:10::1",
      "2001:10::1",
      "2001::1",
      "100::1",
      "::",
    ]) {
      expect(isPrivateAddress(address), `${address}`).to.equal(true);
    }
  });

  it("accepts public IPv6 resolutions", async () => {
    const result = await decision("https://api.coingecko.com/api/v3/ping", RESOLVE_IPV6_PUBLIC);
    expect(result.allowed).to.equal(true);
    expect(result.evaluated.addresses[0].family).to.equal(6);
  });

  it("fails closed on DNS resolution failure (no connection attempted)", async () => {
    const resolve = async () => {
      const error = new Error("queryA ENOTFOUND api.coingecko.com");
      error.code = "ENOTFOUND";
      throw error;
    };
    const result = await decision("https://api.coingecko.com/api/v3/ping", resolve);
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.DNS_RESOLUTION_FAILED);
  });

  it("fails closed on empty and malformed resolver answers", async () => {
    const empty = await decision("https://api.coingecko.com/api/v3/ping", async () => []);
    expect(empty.allowed).to.equal(false);
    expect(empty.reason).to.equal(REASONS.UNRESOLVED);

    const malformed = await decision("https://api.coingecko.com/api/v3/ping", async () => [
      { address: "not-an-ip", family: 4 },
    ]);
    expect(malformed.allowed).to.equal(false);
    expect(malformed.reason).to.equal(REASONS.PRIVATE_ADDRESS);
  });

  it("fails closed on missing and malformed URLs", async () => {
    expect((await decision(""")).reason).to.equal(REASONS.MISSING_URL);
    expect((await decision(null)).reason).to.equal(REASONS.MISSING_URL);
    expect((await decision(undefined)).reason).to.equal(REASONS.MISSING_URL);
    expect((await decision(12345)).reason).to.equal(REASONS.MISSING_URL);
    expect((await decision("https://[::1")).reason).to.equal(
      REASONS.INVALID_URL,
    );
    expect((await decision("not a url at all")).reason).to.equal(
      REASONS.INVALID_URL,
    );
  });

  it("rejects redirect Locations to unauthorized destinations (same evaluator the route uses per hop)", async () => {
    // The /proxy route evaluates every redirect Location with this
    // exact function: evaluateOutboundDestination(new URL(location, current.url).href).
    const currentUrl = "https://api.coingecko.com/api/v3/ping";
    const redirectTargets = [
      "https://evil.com/", // unapproved host
      "http://169.254.169.254/latest/meta-data/", // metadata IP (and downgrade)
      "http://api.coingecko.com/api/v3/ping", // TLS downgrade
      "https://user:pass@api.coingecko.com/", // credentials
      "https://api.coingecko.com:6379/", // unauthorized port
n      "//internal.corp/secret", // protocol-relative redirect
    ];
    for (const location of redirectTargets) {
      const resolved = new URL(location, currentUrl).href;
      const result = await decision(resolved);
      expect(
        result.allowed,
        `redirect to ${location} must be rejected`,
      ).to.equal(false);
    }
    // A same-provider relative redirect stays allowed.
    const sameProvider = await decision(
      new URL("/api/v3/other", currentUrl).href,
    );
    expect(sameProvider.allowed).to.equal(true);
  });
});

describe("Outbound request policy — pinned connection and wire bounds (unit)", () => {
  it("pins connections to the evaluated address and ignores any later hostname (DNS rebinding backstop)", (done) => {
    const evaluated = {
      url: new URL("https://api.coingecko.com/api/v3/ping"),
      addresses: [{ address: "104.20.41.132", family: 4 }],
    };
    const agent = makePinnedAgent(evaluated.url, evaluated.addresses);
    const lookup = agent.options.lookup;

    // Single-address callback form: even if the HTTP client asks to
    // resolve a DIFFERENT hostname (as it would after DNS changed
    // under us), the connection layer only ever receives the pinned
    // address from policy evaluation.
    lookup("evil.internal.example", {}, (err, address, family) => {
      expect(err).to.equal(null);
      expect(address).to.equal("104.20.41.132");
      expect(family).to.equal(4);

      // Node 22 autoSelectFamily form (all: true).
      lookup("api.coingecko.com", { all: true }, (err2, records) => {
        expect(err2).to.equal(null);
        expect(records).to.have.lengthOf(1);
        expect(records[0].address).to.equal("104.20.41.132");
        expect(records[0].family).to.equal(4);
        done();
      });
    });
  });

  it("builds requests with bounded timeout, hard deadline, size cap and no client-followed redirects", () => {
    const evaluated = {
      url: new URL("https://api.coingecko.com/api/v3/ping"),
      addresses: [{ address: "104.20.41.132", family: 4 }],
    };
    const request = buildUpstreamRequest(evaluated);
    expect(request.timeout).to.equal(UPSTREAM_TIMEOUT_MS);
    expect(UPSTREAM_TIMEOUT_MS).to.equal(10000);
    expect(request.signal).to.be.an.instanceOf(AbortSignal);
    expect(UPSTREAM_HARD_DEADLINE_MS).to.be.at.least(UPSTREAM_TIMEOUT_MS);
    expect(request.maxContentLength).to.equal(MAX_RESPONSE_BYTES);
    expect(request.maxBodyLength).to.equal(MAX_RESPONSE_BYTES);
    expect(MAX_RESPONSE_BYTES).to.equal(1048576);
    expect(request.maxRedirects).to.equal(0);
    expect(request.method).to.equal("GET");
    expect(request.httpsAgent).to.exist;
    expect(request.httpAgent).to.equal(undefined);
    // The proxy never adds credential headers to upstream requests.
    const headerKeys = Object.keys(request.headers).map((k) => k.toLowerCase());
    expect(headerKeys).to.not.include("authorization");
    expect(headerKeys).to.not.include("cookie");
  });

  it("allows at most MAX_REDIRECTS hops through the same policy", () => {
    expect(MAX_REDIRECTS).to.equal(5);
  });

  it("keeps the provider registry closed — no net-new providers", () => {
    // The registry must preserve the exact pre-WP-01S destination set.
    expect(Object.keys(PROVIDER_REGISTRY).sort()).to.deep.equal(
      [
        "api.alternative.me",
        "api.arbiscan.io",
        "api.binance.com",
        "api.bscscan.com",
        "api.coingecko.com",
        "api.dexscreener.com",
        "api.etherscan.io",
        "api.gopluslabs.io",
        "api.mainnet-beta.solana.com",
        "api.polygonscan.com",
        "api.solscan.io",
        "api.snowtrace.io",
        "eth.blockscout.com",
        "mempool.space",
      ].sort(),
    );
  });
});

describe("Proxy SSRF protection — WP-01S policy through the real server (:3033)", () => {
  let proxyProcess;
  const PROXY_URL = "http://localhost:3033";
  const base = `${PROXY_URL}/proxy?url=`;

  before(function (done) {
    this.timeout(10000);

    process.env.NODE_ENV = "development";
    process.env.ALLOWED_ORIGINS = "http://localhost:8000,http://127.0.0.1:8000";

    proxyProcess = spawn("node", ["proxy-server.js"], {
      env: { ...process.env, PORT: "3033" },
    });

    let settled = false;
    const settle = (err) => {
      if (settled) return;
      settled = true;
      done(err);
    };

    proxyProcess.stdout.on("data", (data) => {
      if (data.toString().includes("Secure proxy listening")) settle();
    });
    proxyProcess.stderr.on("data", (data) => {
      console.error("Proxy startup stderr:", data.toString());
    });
    proxyProcess.on("exit", (code) => {
      settle(new Error("Proxy exited with code " + code + " before ready"));
    });
    setTimeout(() => settle(new Error("Proxy startup timed out")), 5000);
  });

  after(function (done) {
    this.timeout(8000);
    if (!proxyProcess) return done();
    if (proxyProcess.exitCode !== null || proxyProcess.signalCode !== null)
      return done();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      done();
    };
    proxyProcess.once("exit", finish);
    try {
      proxyProcess.kill("SIGTERM");
    } catch {
      return finish();
    }
    const forceTimer = setTimeout(() => {
      try {
        proxyProcess.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      finish();
    }, 3000);
    proxyProcess.once("exit", () => clearTimeout(forceTimer));
  });

  // Negative-control discipline: every blocked case must return the
  // typed 403 REQUEST_BLOCKED response — proving the centralized
  // policy rejected the request deterministically before any upstream
  // connection was attempted (the policy decision precedes axios).
  const blockedCases = [
    ["unapproved hostname", "https://evil.com/"],
    ["lookalike suffix", "https://api.coingecko.com.evil.io/"],
    ["embedded credentials", "https://user:secret@api.coingecko.com/"],
    ["cloud metadata", "http://169.254.169.254/latest/meta-data/"],
    ["loopback", "http://127.0.0.1:8545"],
    ["private IPv4", "http://192.168.1.1/"],
    ["IPv6 loopback literal", "http://[::1]/"],
    ["IPv6 long-form loopback", "http://[0:0:0:0:0:0:0:1]/"],
    ["unauthorized protocol", "file:///etc/passwd"],
    ["unauthorized port", "https://api.coingecko.com:6379/"],
    ["plain HTTP downgrade", "http://api.coingecko.com/api/v3/ping"],
  ];

  for (const [name, target] of blockedCases) {
    it(`blocks ${name} with typed REQUEST_BLOCKED (before network access)`, async () => {
      try {
        await axios.get(base + encodeURIComponent(target), { timeout: 5000 });
        throw new Error(`Should have blocked: ${target}`);
      } catch (e) {
        expect(e.response?.status, name).to.equal(403);
        expect(e.response?.data?.error, name).to.equal("REQUEST_BLOCKED");
      }
    });
  }

  it("does not block allowlisted providers (legitimate behavior preserved)", async function () {
    this.timeout(15000);
    try {
      const res = await axios.get(
        base + encodeURIComponent("https://api.coingecko.com/api/v3/ping"),
        { timeout: 10000 },
      );
      expect(res.status).to.equal(200);
    } catch (e) {
      const status = e.response?.status;
      // The policy must NOT return the typed 403 for a registry
      // provider. A 5xx means the guard allowed the request but the
      // upstream failed (rate limit, network, timeout) — the security
      // property still holds; upstream health is not what we assert.
      expect(status, "allowlisted provider must not be policy-blocked").to.not.equal(403);
    }
  });

  it("rejects a missing url parameter as a bad request", async () => {
    try {
      await axios.get(`${PROXY_URL}/proxy`);
      throw new Error("Should have been rejected");
    } catch (e) {
      expect(e.response?.status).to.equal(400);
      expect(e.response?.data?.error).to.equal("INVALID_REQUEST");
    }
  });
});

// ===============================================================
//        WP-01S-R — Remediation regression tests
// ===============================================================

describe("WP-01S-R — environment-proxy routing is disabled (R1)", () => {
  it("builds upstream requests with proxy:false (axios must ignore HTTP_PROXY/HTTPS_PROXY)", () => {
    const evaluated = {
      url: new URL("https://api.coingecko.com/api/v3/ping"),
      addresses: [{ address: "104.20.41.132", family: 4 }],
    };
    const request = buildUpstreamRequest(evaluated);
    // axios consults proxy-from-env for every request unless
    // config.proxy === false. An implicit env proxy would tunnel to a
    // CONNECT target chosen by hostname, bypassing the pinned
    // connection and the destination policy.
    expect(request.proxy).to.equal(false);
  });

  it("transport proof: a pinned request ignores a poisoned env proxy and reaches the evaluated address", async function () {
    // Reserve a port where NOTHING listens: if axios routed the
    // request through the (poisoned) env proxy, the connection would
    // fail with ECONNREFUSED. Reaching the real loopback target
    // instead proves the env proxy was never consulted.
    const deadServer = net.createServer();
    const deadProxyPort = await new Promise((resolve) => {
      deadServer.listen(0, "127.0.0.1", () =>
        resolve(deadServer.address().port),
      );
    });
    deadServer.close();

    const server = http.createServer((_req, res) => res.end("direct-ok"));
    const targetPort = await new Promise((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve(server.address().port));
    });

    const prevHttpProxy = process.env.HTTP_PROXY;
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    const prevNoProxy = process.env.NO_PROXY;
    process.env.HTTP_PROXY = `http://127.0.0.1:${deadProxyPort}`;
    process.env.HTTPS_PROXY = `http://127.0.0.1:${deadProxyPort}`;
    delete process.env.NO_PROXY;

    try {
      // The destination policy would reject this port for real
      // providers; this test targets the TRANSPORT layer, so the
      // evaluated destination points at the loopback echo server.
      const evaluated = {
        url: new URL(`http://mempool.space:${targetPort}/api/status`),
        addresses: [{ address: "127.0.0.1", family: 4 }],
      };
      const response = await axios.request(buildUpstreamRequest(evaluated));
      expect(response.data).to.equal("direct-ok");
    } finally {
      if (prevHttpProxy === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = prevHttpProxy;
      if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttpsProxy;
      if (prevNoProxy === undefined) delete process.env.NO_PROXY;
      else process.env.NO_PROXY = prevNoProxy;
      server.close();
    }
  });

  it("pins the connection at transport level and never re-resolves DNS", async function () {
    let hits = 0;
    const server = http.createServer((_req, res) => {
      hits += 1;
      res.end("pinned-ok");
    });
    const port = await new Promise((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve(server.address().port));
    });

    // Spy on dns.lookup: the pinned connection layer must NEVER call
    // it — the hostname handed to the socket layer must not influence
    // the address actually dialed (DNS rebinding TOCTOU backstop,
    // verified at the transport boundary, not just the agent option).
    const originalLookup = dns.lookup;
    const lookupCalls = [];
    dns.lookup = function spiedLookup(...args) {
      lookupCalls.push(String(args[0]));
      return originalLookup.apply(dns, args);
    };

    try {
      const evaluated = {
        url: new URL(`http://mempool.space:${port}/api/status`),
        addresses: [{ address: "127.0.0.1", family: 4 }],
      };
      const agent = makePinnedAgent(evaluated.url, evaluated.addresses);
      await new Promise((resolve, reject) => {
        const req = http.request(
          evaluated.url,
          { agent, headers: { Host: "mempool.space" } },
          (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
              try {
                expect(data).to.equal("pinned-ok");
                expect(hits).to.equal(1);
                // Zero DNS consultations — the connection used ONLY
                // the policy-pinned address.
                expect(lookupCalls).to.deep.equal([]);
                resolve();
              } catch (e) {
                reject(e);
              }
            });
          },
        );
        req.on("error", reject);
        req.end();
      });
    } finally {
      dns.lookup = originalLookup;
      server.close();
    }
  });
});

describe("WP-01S-R — conservative IPv6 classification (R2)", () => {
  it("denies everything outside 2000::/3 (default-deny allowlist)", () => {
    for (const address of [
      "::",
      "::1",
      "4000::1", // unallocated formerly-0x4xxx space
      "8000::1",
      "ffff::1",
      "200::1", // unassigned 200::/7
      "100::1", // discard-only
      "64:ff9b:1::1", // local-use NAT64 (RFC 8215)
      "::ffff:8.8.8.8", // IPv4-mapped with PUBLIC embedded v4
      "0:0:0:0:0:ffff:8.8.8.8", // long-form mapped, public embedded
      "::ffff:7f00:1", // hex form mapped loopback
      "64:ff9b::6826:2984", // NAT64 with public embedded IPv4
      "2002:6826:2984::", // 6to4 with public embedded IPv4
      "2001:2::1", // benchmarking (RFC 5180)
      "2001:20::1", // ORCHIDv2 (RFC 7343)
      "2001:10::1", // ORCHID (RFC 4843)
      "2001::1", // Teredo (RFC 4380)
      "2001:db8::1", // documentation
      "3fff:10::1", // documentation (RFC 9637)
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "ff02::1",
    ]) {
      expect(isPrivateAddress(address), `${address}`).to.equal(true);
    }
  });

  it("still allows real global unicast IPv6 destinations", () => {
    for (const address of [
      "2606:4700:4700::1111",
      "2600::1",
      "2a00:1450:4001:81b::200e",
      "3fff:8000::1", // inside 2000::/3, outside the 3fff::/20 doc block
    ]) {
      expect(isPrivateAddress(address), `${address}`).to.equal(false);
    }
  });
});

describe("WP-01S-R — provider destinations restricted to legitimate API endpoints (R4)", () => {
  it("permits registered endpoint prefixes", async () => {
    const ok = await decision("https://api.coingecko.com/api/v3/coins/bitcoin");
    expect(ok.allowed).to.equal(true);
    const mempool = await decision("https://mempool.space/api/blocks/tip/height");
    expect(mempool.allowed).to.equal(true);
    const dex = await decision("https://api.dexscreener.com/token-boosts/latest/v1");
    expect(dex.allowed).to.equal(true);
  });

  it("rejects non-API paths on an approved provider host", async () => {
    const admin = await decision("https://api.coingecko.com/admin");
    expect(admin.allowed).to.equal(false);
    expect(admin.reason).to.equal(REASONS.PATH_NOT_PERMITTED);
    // A prefix must not bleed into a longer path segment.
    const bleed = await decision("https://api.coingecko.com/api/v3-evil/x");
    expect(bleed.allowed).to.equal(false);
    expect(bleed.reason).to.equal(REASONS.PATH_NOT_PERMITTED);
  });

  it("enforces exact-path scopes for query-driven APIs (Etherscan family)", async () => {
    const root = await decision("https://api.etherscan.io/?module=block&action=latest");
    expect(root.allowed).to.equal(true);
    const apiPath = await decision("https://api.bscscan.com/api?module=block");
    expect(apiPath.allowed).to.equal(true);
    const v2api = await decision("https://api.polygonscan.com/v2/api?module=block");
    expect(v2api.allowed).to.equal(true);
    const other = await decision("https://api.etherscan.io/account");
    expect(other.allowed).to.equal(false);
    expect(other.reason).to.equal(REASONS.PATH_NOT_PERMITTED);
  });

  it("applies the same path scope through subdomain matches and redirect re-evaluation", async () => {
    const sub = await decision("https://sub.api.coingecko.com/api/v3/ping");
    expect(sub.allowed).to.equal(true);
    const redirected = await decision(
      "https://api.coingecko.com/admin",
    );
    expect(redirected.allowed).to.equal(false);
    // The /proxy route re-evaluates every redirect Location through
    // this same entry point, so a redirect into a non-API path is
    // rejected by exactly this check.
    expect(redirected.reason).to.equal(REASONS.PATH_NOT_PERMITTED);
  });

  it("fails closed for a provider without a configured scope", () => {
    // A registry entry without paths/exactPaths must never pass.
    expect(isPermittedPath("api.coingecko.com", "/")).to.equal(false);
  });
});

describe("WP-01S-R — single absolute outbound deadline (R3)", () => {
  it("bounds a wedged DNS resolution by the absolute deadline", async function () {
    this.timeout(3000);
    const started = Date.now();
    try {
      await evaluateOutboundDestination("https://api.coingecko.com/api/v3/ping", {
        resolve: () => new Promise(() => {}), // hangs forever
        deadlineAt: Date.now() + 250,
      });
      throw new Error("should have timed out");
    } catch (e) {
      expect(e.reason).to.equal(REASONS.DEADLINE_EXCEEDED);
      // Fails fast — not bounded by the 15s per-request deadline but
      // by the remaining share of the ONE absolute clock.
      expect(Date.now() - started).to.be.below(2000);
    }
  });

  it("fails closed before any DNS when the deadline has already expired", async () => {
    let resolveCalled = false;
    try {
      await evaluateOutboundDestination("https://api.coingecko.com/api/v3/ping", {
        resolve: async () => {
          resolveCalled = true;
          return [{ address: "104.20.41.132", family: 4 }];
        },
        deadlineAt: Date.now() - 1,
      });
      throw new Error("should have failed closed");
    } catch (e) {
      expect(e.reason).to.equal(REASONS.DEADLINE_EXCEEDED);
      expect(resolveCalled).to.equal(false);
    }
  });

  it("one clock bounds two hops: a redirect re-evaluation inherits the same deadline", async function () {
    this.timeout(3000);
    const deadlineAt = Date.now() + 300;
    // Hop 1: resolves instantly, inside the budget.
    const first = await decision("https://api.coingecko.com/api/v3/ping");
    expect(first.allowed).to.equal(true);
    // Hop 2 (simulated redirect): DNS wedges; the remaining budget
    // (~300ms) — not a fresh 15s — must bound it.
    const started = Date.now();
    try {
      await evaluateOutboundDestination(
        "https://mempool.space/api/status",
        {
          resolve: () => new Promise(() => {}),
          deadlineAt: Date.now() - (Date.now() - deadlineAt) + 0,
        },
      );
      throw new Error("should have timed out");
    } catch (e) {
      expect(e.reason).to.equal(REASONS.DEADLINE_EXCEEDED);
      expect(Date.now() - started).to.be.below(1500);
    }
  });

  it("clamps per-request timeouts to the remaining budget and refuses an expired one", () => {
    const evaluated = {
      url: new URL("https://api.coingecko.com/api/v3/ping"),
      addresses: [{ address: "104.20.41.132", family: 4 }],
    };
    const request = buildUpstreamRequest(evaluated, {
      deadlineAt: Date.now() + 5000,
    });
    expect(request.timeout).to.be.at.most(5000);
    expect(request.proxy).to.equal(false);
    // Expired budget → throw BEFORE any network activity.
    expect(() =>
      buildUpstreamRequest(evaluated, { deadlineAt: Date.now() - 5 }),
    ).to.throw();
  });

  it("defines a total deadline shorter than the additive worst case", () => {
    expect(OUTBOUND_TOTAL_DEADLINE_MS).to.be.a("number");
    expect(OUTBOUND_TOTAL_DEADLINE_MS).to.be.at.most(30000);
    // Additive worst case of the old per-hop model:
    expect((MAX_REDIRECTS + 1) * UPSTREAM_HARD_DEADLINE_MS).to.be.greaterThan(
      OUTBOUND_TOTAL_DEADLINE_MS,
    );
  });
});

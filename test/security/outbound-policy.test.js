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
  MAX_RESPONSE_BYTES,
  isPrivateAddress,
  evaluateOutboundDestination,
  makePinnedAgent,
  buildUpstreamRequest,
} = require("../../server/outbound-policy");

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
  it("allows every registry provider over HTTPS with a public resolution", async () => {
    for (const domain of Object.keys(PROVIDER_REGISTRY)) {
      const result = await decision(`https://${domain}/`);
      expect(result.allowed, `${domain} must be allowed`).to.equal(true);
      expect(result.evaluated.provider).to.equal(domain);
      expect(result.evaluated.addresses.length).to.be.at.least(1);
    }
  });

  it("allows subdomains of registry providers (existing contract)", async () => {
    const result = await decision("https://api.sub.api.coingecko.com/");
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
    const implicit = await decision("https://api.coingecko.com/");
    expect(implicit.allowed).to.equal(true);
    const explicit = await decision("https://api.coingecko.com:443/");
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
      const result = await decision("https://api.coingecko.com/", resolve);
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
    const result = await decision("https://api.coingecko.com/", resolve);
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
      const result = await decision("https://api.coingecko.com/", resolve);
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
    // 6to4 embedding a PUBLIC address is not itself private.
    expect(isPrivateAddress("2002:6826:2984::")).to.equal(false);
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
    const result = await decision("https://api.coingecko.com/", RESOLVE_IPV6_PUBLIC);
    expect(result.allowed).to.equal(true);
    expect(result.evaluated.addresses[0].family).to.equal(6);
  });

  it("fails closed on DNS resolution failure (no connection attempted)", async () => {
    const resolve = async () => {
      const error = new Error("queryA ENOTFOUND api.coingecko.com");
      error.code = "ENOTFOUND";
      throw error;
    };
    const result = await decision("https://api.coingecko.com/", resolve);
    expect(result.allowed).to.equal(false);
    expect(result.reason).to.equal(REASONS.DNS_RESOLUTION_FAILED);
  });

  it("fails closed on empty and malformed resolver answers", async () => {
    const empty = await decision("https://api.coingecko.com/", async () => []);
    expect(empty.allowed).to.equal(false);
    expect(empty.reason).to.equal(REASONS.UNRESOLVED);

    const malformed = await decision("https://api.coingecko.com/", async () => [
      { address: "not-an-ip", family: 4 },
    ]);
    expect(malformed.allowed).to.equal(false);
    expect(malformed.reason).to.equal(REASONS.PRIVATE_ADDRESS);
  });

  it("fails closed on missing and malformed URLs", async () => {
    expect((await decision("")).reason).to.equal(REASONS.MISSING_URL);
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
      "//internal.corp/secret", // protocol-relative redirect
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

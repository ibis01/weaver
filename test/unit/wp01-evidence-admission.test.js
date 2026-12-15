// WP-01E regression fixtures — evidence admission contract
// (scenarios 24-25) plus the six quality states.
// Contract: missing/invalid/stale/conflicting/unavailable are
// distinct; admitted values carry full provenance; legacy records
// with unresolved identities are quarantined, never guessed; the
// SAME semantic module serves browser and Worker contexts.
const { expect } = require("chai");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const ADM = W.evidenceAdmission;
const T0 = 1_700_000_000_000;
const ETH_A = `eip155:1/erc20:0x${"a".repeat(40)}`;

describe("WP-01D evidence admission contract", () => {
  it("quality states are a frozen, closed set with seven members", () => {
    // WP-01C adds UNVERIFIED: a value whose provenance does not
    // establish it as an observed fact (ambiguous upstream zero). The
    // set stays closed and frozen.
    expect(Object.keys(ADM.QUALITY).sort()).to.deep.equal(
      [
        "CONFLICTING",
        "INVALID",
        "MISSING",
        "OBSERVED",
        "STALE",
        "UNAVAILABLE",
        "UNVERIFIED",
      ].sort(),
    );
    expect(Object.isFrozen(ADM.QUALITY)).to.equal(true);
  });

  it("observed: a complete observation carries full provenance and a deterministic id", () => {
    const input = {
      metric: "price.usd",
      value: "0.25",
      valueKind: "price",
      unit: "usd",
      source: "dexscreener",
      sourceReference: "https://api.dexscreener.com/latest/dex/tokens/0xabc",
      observedAt: T0 - 60000,
      receivedAt: T0,
      expiresAt: T0 + 15 * 60 * 1000,
      methodologyVersion: "discovery-v3",
      assetId: ETH_A,
      pool: { chainId: "ethereum", poolAddress: `0x${"e".repeat(40)}` },
    };
    const a = ADM.admitObservation(input, { now: T0, evaluatedAt: T0 });
    const b = ADM.admitObservation(input, { now: T0, evaluatedAt: T0 });
    expect(a.ok).to.equal(true);
    expect(b.ok).to.equal(true);
    expect(a.observation.quality).to.equal("observed");
    expect(a.observation.value).to.equal(0.25);
    expect(a.observation.assetId).to.equal(ETH_A);
    expect(a.observation.poolId).to.equal(`eip155:1/pool:0x${"e".repeat(40)}`);
    expect(a.observation.observedAt).to.equal(T0 - 60000);
    expect(a.observation.observationId).to.equal(b.observation.observationId);
    expect(Object.isFrozen(a.observation)).to.equal(true);
  });

  it("missing: no reported value → quality missing, value null (never 0)", () => {
    const r = ADM.admitObservation(
      { metric: "volume24h.usd", source: "dexscreener", methodologyVersion: "v1", assetId: ETH_A },
      { now: T0, evaluatedAt: T0 },
    );
    expect(r.observation.quality).to.equal("missing");
    expect(r.observation.value).to.equal(null);
  });

  it("invalid: out-of-domain values are invalid, not clamped or zeroed", () => {
    const negPrice = ADM.admitObservation(
      { metric: "price.usd", value: -3, valueKind: "price", source: "s", methodologyVersion: "v1", assetId: ETH_A },
      { now: T0, evaluatedAt: T0 },
    );
    expect(negPrice.observation.quality).to.equal("invalid");
    expect(negPrice.observation.value).to.equal(null);
    const junk = ADM.admitObservation(
      { metric: "txns24h", value: "12abc", valueKind: "nonNegativeInteger", source: "s", methodologyVersion: "v1", assetId: ETH_A },
      { now: T0, evaluatedAt: T0 },
    );
    expect(junk.observation.quality).to.equal("invalid");
  });

  it("unavailable: provider-reported absence is distinct from missing", () => {
    const r = ADM.admitObservation(
      {
        metric: "security.goplus",
        value: null,
        source: "goplus",
        sourceReported: false,
        methodologyVersion: "v1",
        assetId: ETH_A,
      },
      { now: T0, evaluatedAt: T0 },
    );
    expect(r.observation.quality).to.equal("unavailable");
    expect(r.observation.value).to.equal(null);
  });

  it("conflicting: disagreement is recorded, not averaged away", () => {
    const r = ADM.admitObservation(
      {
        metric: "security.lpLock",
        value: "unlocked",
        conflictingWith: "provider-reported",
        source: "goplus",
        methodologyVersion: "v1",
        assetId: ETH_A,
      },
      { now: T0, evaluatedAt: T0 },
    );
    expect(r.observation.quality).to.equal("conflicting");
  });

  it("malformed inputs and required fields are rejected without throwing", () => {
    expect(ADM.admitObservation(null).ok).to.equal(false);
    expect(ADM.admitObservation({ metric: "m" }).ok).to.equal(false); // no source
    const polluted = JSON.parse('{"metric":"m","source":"s","methodologyVersion":"v1","__proto__":{"x":1}}');
    expect(ADM.admitObservation(polluted, { now: T0, evaluatedAt: T0 }).ok).to.equal(false);
    expect(ADM.admitObservation({ metric: "m", source: "s", methodologyVersion: "v1", value: 1, valueKind: "nope" }).ok).to.equal(false);
  });

  it("S24: legacy records with unresolved identities are quarantined, not guessed", () => {
    // Direct quarantine of a legacy record:
    const legacy = { symbol: "OLDCOIN", price: 3, observedAt: T0 - 5000 };
    const q = ADM.quarantineLegacyRecord(legacy, { reason: "no chain/contract", now: T0 });
    expect(q.ok).to.equal(true);
    expect(q.quarantine.quarantined).to.equal(true);
    expect(q.quarantine.assetId).to.equal(null);
    expect(q.quarantine.preservedRecord).to.deep.equal(legacy); // non-destructive
    expect(Object.isFrozen(q.quarantine)).to.equal(true);
    // Admission without identity produces an unresolved quarantine marker:
    const r = ADM.admitObservation(
      { metric: "price.usd", value: 3, valueKind: "price", source: "legacy", methodologyVersion: "v1", symbol: "OLDCOIN" },
      { now: T0, evaluatedAt: T0 },
    );
    expect(r.ok).to.equal(true);
    expect(r.observation.assetId).to.equal(null);
    expect(r.observation.unresolvedIdentity.kind).to.equal("unresolved");
    expect(r.observation.unresolvedIdentity.symbol).to.equal("OLDCOIN");
    expect(r.observation.unresolvedIdentity.assetId).to.equal(null);
  });

  it("S25: browser and Worker semantics are identical — one module, no duplicate authority", () => {
    // Evaluate the SAME module sources in a bare CommonJS sandbox
    // (no window, no W) — the environment a Cloudflare Worker or a
    // plain Node import would see — and compare canonical outputs
    // against the jsdom-loaded W versions.
    const srcDir = path.join(__dirname, "..", "..", "js", "intelligence");
    const files = ["numeric.js", "asset-identity.js", "temporal.js", "evidence-admission.js"];
    const script = files
      .map((f) => fs.readFileSync(path.join(srcDir, f), "utf8"))
      .join("\n;\n") +
      `
      const id = W.assetIdentity.createAssetIdentity({ chainId: "ethereum", address: "0x" + "a".repeat(40) });
      const chain = W.assetIdentity.normalizeChainId("solana");
      const N = W.numericIntegrity;
      const T = W.temporalIntegrity;
      const ADM = W.evidenceAdmission;
      const adm = ADM.admitObservation({
        metric: "price.usd", value: 1.5, valueKind: "price", source: "s",
        observedAt: ${T0 - 60000}, receivedAt: ${T0}, methodologyVersion: "v1",
        assetId: "eip155:1/erc20:0x" + "a".repeat(40),
      }, { now: ${T0}, evaluatedAt: ${T0} });
      module.exports = {
        assetId: id.assetId,
        solChain: chain.chainId,
        nullParse: N.parseFiniteNumber(null),
        emptyStringParse: N.parseFiniteNumber(""),
        zeroPreserved: N.parseNonNegativeNumber(0),
        freshnessUnknown: T.computeFreshnessAt(null, 3600000, ${T0}),
        freshnessFuture: T.computeFreshnessAt(${T0 + 3600000}, 3600000, ${T0}),
        quality: adm.observation.quality,
        value: adm.observation.value,
        observedAt: adm.observation.observedAt,
      };
      `;
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp01-parity-"));
    const entry = path.join(sandboxDir, "parity.js");
    const resultFile = path.join(sandboxDir, "result.json");
    fs.writeFileSync(entry, script + `\nrequire("fs").writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify(module.exports));\n`);
    // The sandboxed modules console.log load banners; the result is
    // exchanged via a file so stdout noise cannot corrupt the receipt.
    execFileSync(process.execPath, [entry], { encoding: "utf8", cwd: sandboxDir });
    const bare = JSON.parse(fs.readFileSync(resultFile, "utf8"));

    // The same operations through the jsdom-loaded W (browser path):
    const browser = {
      assetId: W.assetIdentity.createAssetIdentity({ chainId: "ethereum", address: "0x" + "a".repeat(40) }).assetId,
      solChain: W.assetIdentity.normalizeChainId("solana").chainId,
      nullParse: W.numericIntegrity.parseFiniteNumber(null),
      emptyStringParse: W.numericIntegrity.parseFiniteNumber(""),
      zeroPreserved: W.numericIntegrity.parseNonNegativeNumber(0),
      freshnessUnknown: W.temporalIntegrity.computeFreshnessAt(null, 3600000, T0),
      freshnessFuture: W.temporalIntegrity.computeFreshnessAt(T0 + 3600000, 3600000, T0),
      quality: W.evidenceAdmission.admitObservation(
        {
          metric: "price.usd", value: 1.5, valueKind: "price", source: "s",
          observedAt: T0 - 60000, receivedAt: T0, methodologyVersion: "v1",
          assetId: ETH_A,
        },
        { now: T0, evaluatedAt: T0 },
      ).observation.quality,
      value: W.evidenceAdmission.admitObservation(
        {
          metric: "price.usd", value: 1.5, valueKind: "price", source: "s",
          observedAt: T0 - 60000, receivedAt: T0, methodologyVersion: "v1",
          assetId: ETH_A,
        },
        { now: T0, evaluatedAt: T0 },
      ).observation.value,
      observedAt: W.evidenceAdmission.admitObservation(
        {
          metric: "price.usd", value: 1.5, valueKind: "price", source: "s",
          observedAt: T0 - 60000, receivedAt: T0, methodologyVersion: "v1",
          assetId: ETH_A,
        },
        { now: T0, evaluatedAt: T0 },
      ).observation.observedAt,
    };

    expect(bare).to.deep.equal(browser);
    expect(bare.assetId).to.equal(`eip155:1/erc20:0x${"a".repeat(40)}`);
    expect(bare.nullParse).to.equal(null);
    expect(bare.emptyStringParse).to.equal(null);
    expect(bare.zeroPreserved).to.equal(0);
    expect(bare.freshnessUnknown).to.equal(null);
    expect(bare.freshnessFuture).to.equal(0);
    expect(bare.quality).to.equal("observed");
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  });

  it("the admission contract computes no confidence (single confidence authority preserved)", () => {
    const r = ADM.admitObservation(
      { metric: "price.usd", value: 1, valueKind: "price", source: "s", methodologyVersion: "v1", assetId: ETH_A },
      { now: T0, evaluatedAt: T0 },
    );
    expect(r.observation.confidence).to.equal(undefined);
    expect(r.observation.score).to.equal(undefined);
  });
});

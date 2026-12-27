const { expect } = require("chai");

require("../../js/intelligence/unified-verdict.js");
require("../../js/features/token-analysis.js");

describe("Gem → Shield → Token Analysis → Unified Verdict", function () {
  // The production orchestration runs against explicit provider fixtures.
  // An unavailable external enrichment must not depend on internet latency.

  it("carries a verified Shield assessment into the Token Analysis verdict", async () => {
    const originalCheck = W.shield.check;
    const originalResolve = W.asset.resolve;
    const originalCoin = W.api.coin;
    const originalTechnical = W.technicalAnalysis;
    const originalEvents = W.events;
    const originalEvidence = W.evidence.build;
    const originalAssess = W.securityAdapters.assess;
    const originalFetchJson = W.providerFetch.fetchJson;
    const fallbackCalls = [];
    let unexpectedTransportCalls = 0;

    // EVM Shield returns nested flags, so the real Gem thin-result
    // fallback is reached. Preserve the actual adapter unavailable
    // contract when both providers fail, rather than inventing fields
    // that bypass fallback or manufacturing external evidence.
    W.securityAdapters.assess = async (chain, address, options) => {
      fallbackCalls.push({ chain, address, options });
      return { ok: false, reason: "all-providers-failed", attempts: 2 };
    };
    W.providerFetch.fetchJson = async () => {
      unexpectedTransportCalls++;
      throw new Error("Unexpected provider transport in integration fixture");
    };

    W.shield.check = async () => ({
      riskScore: 12,
      risks: ["Owner not renounced"],
      riskLevel: ["🟢 No identified risk indicators", "no-identified-risk"],
      scoreVersion: "shield-evm-v1",
      flags: { isHoneypot: false, isMintable: false, isProxy: false },
    });
    W.asset.resolve = async () => ({
      symbol: "TEST",
      coingeckoId: "test-token",
      name: "Test Token",
      // WP-01C: the security-evidence registry is keyed by canonical
      // chain-qualified identity — symbol/coingecko strings are never
      // association keys. The analyzed asset therefore carries the
      // contract identity of the Shield-scanned token, exactly as
      // production does when analyzing a token that was scanned by the
      // Gem agent in the same session.
      chainId: "ethereum",
      contractAddress: "0x0000000000000000000000000000000000000001",
    });
    W.api.coin = async () => ({
      market_cap_rank: 50,
      market_data: {
        market_cap: { usd: 1000000 },
        total_volume: { usd: 100000 },
        circulating_supply: 800,
        total_supply: 1000,
        ath: { usd: 2 },
        current_price: { usd: 1 },
      },
    });
    W.technicalAnalysis = {
      analyze: async () => ({
        bias: "bullish",
        score: 72,
        confidence: 70,
        current: 1,
        atr: 0.05,
        multiTimeframe: {
          timeframeAlignment: "4/4",
          liquidityZones: [],
        },
      }),
    };
    W.events = { collectEvents: async () => [] };
    W.evidence.build = () => ({ confidence: 0.8, reasoning: [] });

    try {
      const shield = await W.gems.checkShield(
        "0x0000000000000000000000000000000000000001",
        "ethereum",
        { symbol: "TEST" },
      );
      expect(shield.ok).to.equal(true);
      expect(shield.mergedExternal).to.not.equal(true);
      expect(fallbackCalls).to.deep.equal([{
        chain: "ethereum",
        address: "0x0000000000000000000000000000000000000001",
        options: { merge: true, run: null },
      }]);

      const report = await W.tokenAnalysis.analyze("TEST");
      expect(report.unifiedVerdict).to.exist;
      expect(report.unifiedVerdict.domains.security.status).to.equal(
        "verified",
      );
      expect(report.unifiedVerdict.domains.security.source).to.equal("goplus");
      expect(
        report.unifiedVerdict.provenance.some((p) => p.type === "security"),
      ).to.equal(true);
      expect(report.unifiedVerdict.evidence.status).to.equal("PARTIAL");
      expect(report.unifiedVerdict.scenario.levels).to.equal(null);
      const record = W.trackRecord.capture(report);
      expect(record.weaverSnapshot.asset).to.equal("TEST");
      expect(
        record.weaverSnapshot.unifiedVerdict.domains.security.status,
      ).to.equal("verified");
      expect(record.userDecision.action).to.equal("UNSET");
      expect(fallbackCalls).to.have.length(1);
      expect(unexpectedTransportCalls).to.equal(0);
    } finally {
      W.shield.check = originalCheck;
      W.asset.resolve = originalResolve;
      W.api.coin = originalCoin;
      W.technicalAnalysis = originalTechnical;
      W.events = originalEvents;
      W.evidence.build = originalEvidence;
      W.securityAdapters.assess = originalAssess;
      W.providerFetch.fetchJson = originalFetchJson;
    }
  });
});

// WP-01E regression fixtures — canonical asset identity
// (scenarios 10-17). Identity = chain + contract reference only;
// a symbol never establishes identity; unknown chains are rejected,
// never defaulted.
// Baseline defect class (reproduced on fdb85c82): js/models/asset.js:44
// defaulted unknown coins to "ethereum"; js/features/portfolio.js:20-30
// collided PEPE-ethereum and PEPE-bsc onto `sym:PEPE`.
const { expect } = require("chai");

const A = W.assetIdentity;

const ETH_A_LOWER = "0x" + "a".repeat(40);
const ETH_A_UPPER = "0x" + "A".repeat(40);
const ETH_B = "0x" + "b".repeat(40);
const SOL_MINT = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R"; // real Raydium launchpool mint shape (base58)
const SOL_MINT_VARIANT = "4K3DYJZVP8EMZWUXBBCJEVWSKKK59S5ICNLY3QRKX6R"; // uppercased — invalid as a DIFFERENT address? base58 has no uppercase-only exclusion; different string.

describe("WP-01A canonical asset identity", () => {
  it("S10: EVM addresses normalize case — checksummed and lowercase are the same asset", () => {
    const lower = A.createAssetIdentity({ chainId: "ethereum", address: ETH_A_LOWER });
    const mixed = A.createAssetIdentity({
      chainId: "ethereum",
      address: "0x" + ETH_A_LOWER.slice(2).replace(/a/g, (m, i) => (i % 2 ? "A" : "a")),
    });
    expect(mixed.assetReference).to.equal(ETH_A_LOWER);
    expect(A.sameAsset(lower, mixed)).to.equal(true);
    expect(lower.assetId).to.equal(`eip155:1/erc20:${ETH_A_LOWER}`);
  });

  it("S11: identical addresses on different chains are different assets", () => {
    const eth = A.createAssetIdentity({ chainId: "ethereum", address: ETH_A_LOWER });
    const bsc = A.createAssetIdentity({ chainId: "bsc", address: ETH_A_LOWER });
    expect(eth.assetId).to.equal(`eip155:1/erc20:${ETH_A_LOWER}`);
    expect(bsc.assetId).to.equal(`eip155:56/erc20:${ETH_A_LOWER}`);
    expect(A.sameAsset(eth, bsc)).to.equal(false); // zero cross-chain collisions
  });

  it("S12: different assets sharing a ticker never share an identity (symbol is not identity)", () => {
    const pepeEth = A.createAssetIdentity({ chainId: "ethereum", address: ETH_A_LOWER, symbol: "PEPE" });
    const pepeBsc = A.createAssetIdentity({ chainId: "bsc", address: ETH_B, symbol: "PEPE" });
    expect(pepeEth.symbol).to.equal("PEPE"); // display only
    expect(pepeBsc.symbol).to.equal("PEPE");
    expect(A.sameAsset(pepeEth, pepeBsc)).to.equal(false);
    // Symbol mutation cannot alias identity:
    const renamed = A.createAssetIdentity({ chainId: "ethereum", address: ETH_A_LOWER, symbol: "WOJAK" });
    expect(A.sameAsset(pepeEth, renamed)).to.equal(true);
  });

  it("S13: non-EVM identities are case-sensitive", () => {
    const sol = A.createAssetIdentity({ chainId: "solana", address: SOL_MINT });
    expect(sol.assetId).to.contain("spl:" + SOL_MINT);
    expect(sol.assetReference).to.equal(SOL_MINT); // base58 case preserved
    const other = A.createAssetIdentity({ chainId: "solana", address: SOL_MINT_VARIANT });
    if (SOL_MINT_VARIANT !== SOL_MINT) {
      expect(A.sameAsset(sol, other)).to.equal(false);
    }
    // Invalid base58 (contains 0/O/I/l) rejected:
    expect(A.normalizeAssetAddress("solana", "0OIl" + "x".repeat(40))).to.equal(null);
  });

  it("S14: unsupported chains are rejected — no default Ethereum assignment", () => {
    expect(A.normalizeChainId("tron")).to.equal(null);
    expect(A.normalizeChainId("fantom:250")).to.equal(null); // unknown namespace form
    expect(A.createAssetIdentity({ chainId: "tron", address: "TXYZ" + "a".repeat(30) })).to.equal(null);
    // The five discovery chains and the relay-admitted chains resolve:
    for (const c of ["ethereum", "bsc", "base", "arbitrum", "polygon", "avalanche", "optimism", "fantom", "cronos", "gnosis"]) {
      expect(A.normalizeChainId(c), c).to.be.an("object");
    }
    expect(A.normalizeChainId("solana").chainId).to.equal(
      "solana:5eykt4UsFv8P8NJdTREpYvzqKqZKvdpKuc147dw2N9d",
    );
  });

  it("S15: missing chain is rejected, not guessed", () => {
    expect(A.createAssetIdentity({ address: ETH_A_LOWER })).to.equal(null);
    expect(A.normalizeChainId(undefined)).to.equal(null);
    expect(A.normalizeChainId("")).to.equal(null);
    expect(A.normalizeChainId(null)).to.equal(null);
  });

  it("S16: native and wrapped assets are distinct identities", () => {
    const eth = A.createAssetIdentity({ chainId: "ethereum", native: "ETH" });
    const weth = A.createAssetIdentity({
      chainId: "ethereum",
      address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
      symbol: "WETH",
    });
    expect(eth.kind).to.equal("native");
    expect(eth.assetId).to.equal("eip155:1/native:ETH");
    expect(weth.assetId).to.equal(
      "eip155:1/erc20:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
    );
    expect(A.sameAsset(eth, weth)).to.equal(false);
  });

  it("S17: multiple pools for one token — distinct pool identities, one token identity", () => {
    const poolA = A.createPoolIdentity({ chainId: "ethereum", poolAddress: ETH_A_LOWER, dexId: "uniswap" });
    const poolB = A.createPoolIdentity({ chainId: "ethereum", poolAddress: ETH_B, dexId: "sushiswap" });
    expect(poolA.poolId).to.equal(`eip155:1/pool:${ETH_A_LOWER}`);
    expect(poolB.poolId).to.equal(`eip155:1/pool:${ETH_B}`);
    expect(A.samePool(poolA, poolB)).to.equal(false);
    expect(A.samePool(poolA, A.createPoolIdentity({ chainId: "ethereum", pairAddress: ETH_A_LOWER }))).to.equal(true);
    // Token identity vs pool identity are separate kinds:
    const token = A.createAssetIdentity({ chainId: "ethereum", address: ETH_A_LOWER });
    expect(A.sameAsset(token, poolA)).to.equal(false); // pool is never a token
    expect(poolA.kind).to.equal("pool");
    expect(token.kind).to.equal("token");
  });

  it("parse/sameAsset round-trip and canonical string parsing", () => {
    const parsed = A.parseAssetIdentity(`eip155:1/erc20:${ETH_A_LOWER}`);
    expect(parsed.kind).to.equal("token");
    expect(A.sameAsset(parsed, `eip155:1/erc20:${ETH_A_UPPER}`)).to.equal(true);
    expect(A.parseAssetIdentity("not-an-id")).to.equal(null);
    expect(A.parseAssetIdentity("eip155:1/erc20:notanaddress")).to.equal(null);
    expect(A.parseAssetIdentity("eip155:1/spl:" + SOL_MINT)).to.equal(null); // namespace/chain mismatch
  });

  it("portfolio identity keys use canonical identity and stop colliding across chains", () => {
    expect(W.portfolio && typeof W.portfolio.identityKey === "function").to.equal(true);
    const kEth = W.portfolio.identityKey({
      symbol: "PEPE",
      chainId: "ethereum",
      contractAddress: ETH_A_LOWER,
    });
    const kBsc = W.portfolio.identityKey({
      symbol: "PEPE",
      chainId: "bsc",
      contractAddress: ETH_B,
    });
    expect(kEth).to.match(/^wv:eip155:1\/erc20:/);
    expect(kBsc).to.match(/^wv:eip155:56\/erc20:/);
    expect(kEth).to.not.equal(kBsc);
    // Case-normalized EVM inputs produce the same key:
    const kEthChecksum = W.portfolio.identityKey({
      symbol: "PEPE",
      chainId: "ethereum",
      contractAddress: ETH_A_UPPER,
    });
    expect(kEth).to.equal(kEthChecksum);
  });

  it("legacy ticker-only records keep their legacy key (no destructive migration, quarantine from canonical merge)", () => {
    const legacy = W.portfolio.identityKey({ symbol: "oldcoin" });
    expect(legacy).to.equal("sym:OLDCOIN");
    // A resolved canonical holding can never merge with a legacy
    // ticker-only record, even when the ticker matches:
    const canonical = W.portfolio.identityKey({
      symbol: "OLDCOIN",
      chainId: "ethereum",
      contractAddress: ETH_A_LOWER,
    });
    expect(canonical.startsWith("wv:")).to.equal(true);
    expect(canonical).to.not.equal(legacy);
  });
});

// ===============================================================
//      Canonical Asset Identity — CAIP-2 / CAIP-19 compatible
// ===============================================================
// WP-01A (engineering programme, 2026-12-15).
//
// PURPOSE
//   One authority for token and pool identity across the browser
//   bundle and the Worker. Identity is chain + contract (or native
//   reference) ONLY. A symbol is display metadata and never
//   participates in identity (invariant 5).
//
// BASELINE DEFECTS THIS REPLACES (reproduced on fdb85c82):
//   - js/models/asset.js:44 `inferChainId` defaults unknown coins to
//     "ethereum" — silent chain substitution.
//   - js/features/portfolio.js:20-30 `identityKey` falls back to
//     `sym:<SYMBOL>` — identical keys for PEPE on ethereum and PEPE
//     on bsc (cross-chain identity collision, demonstrated).
//
// STANDARDS
//   Chain ids follow CAIP-2 (<namespace>:<reference>):
//     https://standards.chainagnostic.org/CAIPs/caip-2
//   Asset ids follow CAIP-19 (<chainId>/<assetNamespace>:<assetReference>):
//     https://standards.chainagnostic.org/CAIPs/caip-19
//   - EVM chains: namespace "eip155", reference = EIP-155 chain id.
//   - EVM fungible tokens: assetNamespace "erc20".
//   - Solana mainnet: chain id
//     `solana:5eykt4UsFv8P8NJdTREpYvzqKqZKvdpKuc147dw2N9d`
//     (genesis-hash reference per the Solana CAIP-2 namespace);
//     SPL tokens: assetNamespace "spl".
//   - Native assets and pools use the Weaver-local namespaces
//     "native" and "pool" (CAIP-19-shaped; the CAIP-19 registry has
//     no native/pool namespace yet — documented Weaver extension,
//     stable and namespaced so it cannot collide).
//
// RULES ENFORCED HERE
//   - No default chain. Unknown chain input → null. Callers decide
//     whether to quarantine; nothing here guesses (invariant 9 of
//     the WP-01A spec: unresolved identities are quarantined, never
//     repaired by guessing).
//   - EVM addresses normalize to lowercase 0x-hex; Solana base58 is
//     case-SENSITIVE and preserved.
//   - Token identity and pool identity are separate object kinds;
//     a pool id can never equal a token id.
//   - Identity objects are frozen; sameAsset/samePool compare the
//     canonical assetId strings only.
// ===============================================================

(function () {
  // Environment-safe root: browser (window), Worker/Node (globalThis)
  // or bare CommonJS sandbox — no top-level bindings that would
  // collide inside the concatenated bundle. The SAME semantic module
  // therefore serves the browser bundle and a future Worker import
  // without a duplicate authority.
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.assetIdentity = W.assetIdentity || {};

  const VERSION = "weaver-asset-identity-v1";

  const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
  // Solana base58 (excludes 0, O, I, l) public-key/mint lengths.
  const SOLANA_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  // CAIP-2 solana reference: 32-char base58 genesis hash prefix.
  const SOLANA_CAIP2_REF_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32}$/;

  // Canonical Solana mainnet-beta (CAIP-2 genesis-hash reference,
  // verified against namespaces.chainagnostic.org/solana/caip2).
  const SOLANA_MAINNET_CAIP2 =
    "solana:5eykt4UsFv8P8NJdTREpYvzqKqZKvdpKuc147dw2N9d";

  // Weaver-admitted chains. discoverySupported mirrors the Worker's
  // SUPPORTED_DISCOVERY_CHAINS + the Gems UI chain list; proxyOnly
  // chains are relay-admitted but not discovery targets.
  const CHAIN_ALIASES = {
    ethereum: { caip2: "eip155:1", evmChainId: "1", discoverySupported: true },
    "eip155:1": { caip2: "eip155:1", evmChainId: "1", discoverySupported: true },
    "1": { caip2: "eip155:1", evmChainId: "1", discoverySupported: true },

    bsc: { caip2: "eip155:56", evmChainId: "56", discoverySupported: true },
    "eip155:56": { caip2: "eip155:56", evmChainId: "56", discoverySupported: true },
    "56": { caip2: "eip155:56", evmChainId: "56", discoverySupported: true },

    base: { caip2: "eip155:8453", evmChainId: "8453", discoverySupported: true },
    "eip155:8453": { caip2: "eip155:8453", evmChainId: "8453", discoverySupported: true },
    "8453": { caip2: "eip155:8453", evmChainId: "8453", discoverySupported: true },

    arbitrum: { caip2: "eip155:42161", evmChainId: "42161", discoverySupported: true },
    "eip155:42161": { caip2: "eip155:42161", evmChainId: "42161", discoverySupported: true },
    "42161": { caip2: "eip155:42161", evmChainId: "42161", discoverySupported: true },

    polygon: { caip2: "eip155:137", evmChainId: "137", discoverySupported: true },
    "eip155:137": { caip2: "eip155:137", evmChainId: "137", discoverySupported: true },
    "137": { caip2: "eip155:137", evmChainId: "137", discoverySupported: true },

    avalanche: { caip2: "eip155:43114", evmChainId: "43114", discoverySupported: true },
    "eip155:43114": { caip2: "eip155:43114", evmChainId: "43114", discoverySupported: true },
    "43114": { caip2: "eip155:43114", evmChainId: "43114", discoverySupported: true },

    optimism: { caip2: "eip155:10", evmChainId: "10", discoverySupported: false },
    "eip155:10": { caip2: "eip155:10", evmChainId: "10", discoverySupported: false },
    "10": { caip2: "eip155:10", evmChainId: "10", discoverySupported: false },

    fantom: { caip2: "eip155:250", evmChainId: "250", discoverySupported: false },
    "eip155:250": { caip2: "eip155:250", evmChainId: "250", discoverySupported: false },
    "250": { caip2: "eip155:250", evmChainId: "250", discoverySupported: false },

    cronos: { caip2: "eip155:25", evmChainId: "25", discoverySupported: false },
    "eip155:25": { caip2: "eip155:25", evmChainId: "25", discoverySupported: false },
    "25": { caip2: "eip155:25", evmChainId: "25", discoverySupported: false },

    gnosis: { caip2: "eip155:100", evmChainId: "100", discoverySupported: false },
    "eip155:100": { caip2: "eip155:100", evmChainId: "100", discoverySupported: false },
    "100": { caip2: "eip155:100", evmChainId: "100", discoverySupported: false },

    solana: {
      caip2: SOLANA_MAINNET_CAIP2,
      evmChainId: null,
      discoverySupported: true,
    },
    "mainnet-beta": {
      caip2: SOLANA_MAINNET_CAIP2,
      evmChainId: null,
      discoverySupported: true,
    },
  };
  CHAIN_ALIASES[SOLANA_MAINNET_CAIP2] = {
    caip2: SOLANA_MAINNET_CAIP2,
    evmChainId: null,
    discoverySupported: true,
  };
  // normalizeChainId lower-cases its input, so the mixed-case CAIP-2
  // base58 reference needs a lowercase lookup key as well.
  CHAIN_ALIASES[SOLANA_MAINNET_CAIP2.toLowerCase()] =
    CHAIN_ALIASES[SOLANA_MAINNET_CAIP2];

  function _isEvmChainId(caip2) {
    return typeof caip2 === "string" && caip2.startsWith("eip155:");
  }

  // Resolve any admitted chain input (alias, EIP-155 number,
  // canonical CAIP-2) to the canonical CAIP-2 chain id. Returns
  // null for unknown chains — never a default. Unknown must stay
  // unknown.
  function normalizeChainId(input) {
    if (input === null || input === undefined) return null;
    if (typeof input !== "string" && typeof input !== "number") return null;
    const key = String(input).trim().toLowerCase();
    if (!key) return null;
    const entry = CHAIN_ALIASES[key];
    if (!entry) return null;
    return Object.freeze({
      chainId: entry.caip2,
      namespace: entry.caip2.split(":")[0],
      reference: entry.caip2.split(":")[1],
      evmChainId: entry.evmChainId,
      discoverySupported: entry.discoverySupported,
    });
  }

  // Chain-scoped address normalization. EVM → lowercase 0x-hex;
  // Solana base58 → case preserved. Unknown chain or invalid
  // address → null (never a guess, never a silent substitution).
  function normalizeAssetAddress(chainIdInput, address) {
    if (typeof address !== "string") return null;
    const chain = normalizeChainId(chainIdInput);
    if (!chain) return null;
    const trimmed = address.trim();
    if (!trimmed) return null;
    if (chain.namespace === "eip155") {
      const withPrefix = trimmed.startsWith("0x") ? trimmed : "0x" + trimmed;
      if (!EVM_ADDRESS_PATTERN.test(withPrefix)) return null;
      return withPrefix.toLowerCase();
    }
    if (chain.namespace === "solana") {
      if (!SOLANA_ADDRESS_PATTERN.test(trimmed)) return null;
      return trimmed; // base58 is case-sensitive by design
    }
    return null;
  }

  function _freezeIdentity(fields) {
    return Object.freeze(Object.assign(Object.create(null), fields));
  }

  // Canonical token / native-asset identity.
  //   { chainId, address }          → erc20 / spl contract token
  //   { chainId, native: "ETH" }    → Weaver-local native reference
  // `symbol` may be supplied for display and is NEVER part of the
  // identity. Returns null when chain or reference cannot be
  // canonicalized — the caller quarantines; this function never
  // guesses.
  function createAssetIdentity(input) {
    if (!input || typeof input !== "object") return null;
    const chain = normalizeChainId(input.chainId);
    if (!chain) return null; // includes unknown/missing chains
    const displaySymbol =
      typeof input.symbol === "string" && input.symbol.trim()
        ? input.symbol.trim().toUpperCase()
        : null;

    if (input.native !== undefined && input.native !== null) {
      const ref = typeof input.native === "string" ? input.native.trim().toUpperCase() : "";
      if (!ref || ref.length > 16) return null;
      return _freezeIdentity({
        kind: "native",
        chainId: chain.chainId,
        assetNamespace: "native",
        assetReference: ref,
        assetId: chain.chainId + "/native:" + ref,
        symbol: displaySymbol,
        identityContract: VERSION,
      });
    }

    const address = normalizeAssetAddress(chain.chainId, input.address);
    if (!address) return null;
    const ns = chain.namespace === "eip155" ? "erc20" : "spl";
    return _freezeIdentity({
      kind: "token",
      chainId: chain.chainId,
      assetNamespace: ns,
      assetReference: address,
      assetId: chain.chainId + "/" + ns + ":" + address,
      symbol: displaySymbol,
      identityContract: VERSION,
    });
  }

  // Liquidity-pool identity — deliberately a DIFFERENT kind from
  // token identity. Multiple pools for one token produce multiple
  // pool ids while sharing one token asset id.
  function createPoolIdentity(input) {
    if (!input || typeof input !== "object") return null;
    const chain = normalizeChainId(input.chainId);
    if (!chain) return null;
    const address = normalizeAssetAddress(
      chain.chainId,
      input.poolAddress || input.pairAddress,
    );
    if (!address) return null;
    return _freezeIdentity({
      kind: "pool",
      chainId: chain.chainId,
      assetNamespace: "pool",
      assetReference: address,
      poolId: chain.chainId + "/pool:" + address,
      baseAssetId: input.baseAssetId || null,
      dexId: typeof input.dexId === "string" ? input.dexId : null,
      identityContract: VERSION,
    });
  }

  // Parse a CAIP-19-shaped identity string back into an identity
  // object. Validates structure; the assetReference is re-validated
  // against the chain rules. Returns null when malformed.
  function parseAssetIdentity(assetId) {
    if (typeof assetId !== "string") return null;
    const m = assetId.match(/^([^/:]+):([^/]+)\/([^:]+):(.+)$/);
    if (!m) return null;
    const [, ns, ref, assetNamespace, assetReference] = m;
    const chain = normalizeChainId(ns + ":" + ref);
    if (!chain) return null;
    if (assetNamespace === "erc20" || assetNamespace === "spl") {
      const addr = normalizeAssetAddress(chain.chainId, assetReference);
      if (!addr) return null;
      if (chain.namespace === "eip155" && assetNamespace !== "erc20") return null;
      if (chain.namespace === "solana" && assetNamespace !== "spl") return null;
      return _freezeIdentity({
        kind: "token",
        chainId: chain.chainId,
        assetNamespace,
        assetReference: addr,
        assetId: chain.chainId + "/" + assetNamespace + ":" + addr,
        symbol: null,
        identityContract: VERSION,
      });
    }
    if (assetNamespace === "native") {
      if (!/^[A-Z0-9]{1,16}$/.test(assetReference)) return null;
      return _freezeIdentity({
        kind: "native",
        chainId: chain.chainId,
        assetNamespace: "native",
        assetReference,
        assetId: chain.chainId + "/native:" + assetReference,
        symbol: assetReference,
        identityContract: VERSION,
      });
    }
    if (assetNamespace === "pool") {
      const addr = normalizeAssetAddress(chain.chainId, assetReference);
      if (!addr) return null;
      return _freezeIdentity({
        kind: "pool",
        chainId: chain.chainId,
        assetNamespace: "pool",
        assetReference: addr,
        poolId: chain.chainId + "/pool:" + addr,
        baseAssetId: null,
        dexId: null,
        identityContract: VERSION,
      });
    }
    return null;
  }

  // Canonical equality. Unresolved/null identities are never equal
  // to anything (quarantined records must not silently merge).
  function sameAsset(left, right) {
    if (!left || !right) return false;
    const a = typeof left === "string" ? parseAssetIdentity(left) : left;
    const b = typeof right === "string" ? parseAssetIdentity(right) : right;
    if (!a || !b) return false;
    if (a.kind === "pool" || b.kind === "pool") return false;
    return a.assetId === b.assetId;
  }

  function samePool(left, right) {
    if (!left || !right) return false;
    const a = typeof left === "string" ? parseAssetIdentity(left) : left;
    const b = typeof right === "string" ? parseAssetIdentity(right) : right;
    if (!a || !b) return false;
    if (a.kind !== "pool" || b.kind !== "pool") return false;
    return a.poolId === b.poolId;
  }

  // Explicit unresolved identity — the quarantine record for
  // historical data that lacks chain and/or contract information.
  // Preserved as-is, never repaired by guessing.
  function createUnresolvedIdentity(reason, displaySymbol) {
    return _freezeIdentity({
      kind: "unresolved",
      chainId: null,
      assetNamespace: null,
      assetReference: null,
      assetId: null,
      poolId: null,
      symbol:
        typeof displaySymbol === "string" && displaySymbol.trim()
          ? displaySymbol.trim().toUpperCase()
          : null,
      unresolvedReason: String(reason || "unspecified"),
      identityContract: VERSION,
    });
  }

  W.assetIdentity = Object.freeze({
    VERSION,
    SOLANA_MAINNET_CAIP2,
    normalizeChainId,
    normalizeAssetAddress,
    createAssetIdentity,
    createPoolIdentity,
    parseAssetIdentity,
    sameAsset,
    samePool,
    createUnresolvedIdentity,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.assetIdentity;
  }
})();

if (typeof console !== "undefined") {
  console.log("[AssetIdentity] Module loaded — CAIP-compatible identity, no chain guessing.");
}

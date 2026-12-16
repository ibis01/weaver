'use strict';

/**
 * Canonical Ethereum address validation (WP-01S-F acceptance correction A).
 *
 * The committed datasets (e.g. data/pepe-buyer-list/v2.json) store
 * addresses in the canonical on-chain form used across this repository:
 * lowercase "0x" followed by exactly 40 hexadecimal characters. Cache
 * filenames (data/trade-history/0x….json) and upstream request
 * parameters (Blockscout &address=0x…) are derived from that form
 * verbatim, so validation MUST admit the prefix.
 *
 * History: the S2-F guard used /^[0-9a-f]{40}$/ and therefore rejected
 * every real buyer address in the dataset (P0 functional regression —
 * the collector refused 49/49 wallets). This module replaces that guard
 * with canonical validation while preserving the observable pre-S2-F
 * data plane: address format (0x-prefixed lowercase), cache filenames
 * and upstream request semantics are unchanged for every valid entry.
 *
 * - normalizeEthereumAddress(value): lowercases, then enforces
 *   ^0x[0-9a-f]{40}$; returns the canonical form or null. Non-string
 *   input (null/undefined/number/object/array) is rejected without
 *   coercion, so a corrupted or tampered list entry can never steer a
 *   derived filesystem path. EIP-55 mixed-case input is accepted after
 *   lowercasing (checksum casing is display-only; the repository's data
 *   plane is all-lowercase, and lowercasing was the pre-S2-F behavior).
 * - isValidEthereumAddress(value): boolean convenience wrapper.
 * - resolveTradeHistoryPath(baseDir, raw): validates and derives the
 *   output path in one step. A canonical address cannot contain '/',
 *   '\', '..' or NUL, so traversal is impossible after validation; the
 *   resolved-path containment check is kept as defense in depth so a
 *   hostile baseDir can never turn a valid address into an escape.
 */

const path = require('node:path');

const CANONICAL_ETH_ADDRESS_RE = /^0x[0-9a-f]{40}$/;

function normalizeEthereumAddress(value) {
  if (typeof value !== 'string') return null;
  const addr = value.toLowerCase();
  return CANONICAL_ETH_ADDRESS_RE.test(addr) ? addr : null;
}

function isValidEthereumAddress(value) {
  return normalizeEthereumAddress(value) !== null;
}

/**
 * Validate `raw` and derive the trade-history cache path for it in one
 * step. Returns { ok: true, addr, outPath } for a canonical address, or
 * { ok: false, reason } otherwise. outPath is the caller's baseDir +
 * "0x<40-hex>.json" — byte-identical to the committed cache convention.
 */
function resolveTradeHistoryPath(baseDir, raw) {
  const addr = normalizeEthereumAddress(raw);
  if (addr === null) return { ok: false, reason: 'not-canonical-ethereum-address' };
  const outPath = path.join(baseDir, addr + '.json');
  // Defense in depth: the resolved path must land inside the resolved
  // baseDir. Trailing separator prevents a sibling-directory prefix
  // (e.g. ".../trade-history-x") from passing the containment check.
  const baseResolved = path.resolve(baseDir) + path.sep;
  const outResolved = path.resolve(outPath);
  if (!outResolved.startsWith(baseResolved)) {
    return { ok: false, reason: 'path-escapes-base-dir' };
  }
  return { ok: true, addr, outPath };
}

module.exports = {
  CANONICAL_ETH_ADDRESS_RE,
  normalizeEthereumAddress,
  isValidEthereumAddress,
  resolveTradeHistoryPath,
};

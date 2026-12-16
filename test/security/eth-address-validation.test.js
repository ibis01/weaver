'use strict';

/**
 * WP-01S-F acceptance correction A — P0 regression tests.
 *
 * The S2-F address guard (/^[0-9a-f]{40}$/) rejected the canonical
 * "0x"-prefixed addresses used by the committed dataset, so the
 * trade-history collector refused every real buyer (49/49). These tests
 * EXECUTE the validator against the actual committed dataset
 * (data/pepe-buyer-list/v2.json) and the committed cache corpus
 * (data/trade-history/) plus hostile inputs — admission and rejection
 * behavior is verified by running code, not by source-text assertions.
 *
 * Behavior contract preserved from the pre-S2-F collector:
 *   - every valid dataset entry is admitted;
 *   - the derived cache filename stays "0x<40-hex>.json" (matches the
 *     committed data/trade-history/ corpus byte-for-byte);
 *   - the derived upstream request value equals the lowercased dataset
 *     address (same Blockscout &address= semantics);
 *   - malformed entries and path-traversal payloads are refused.
 */

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const {
  CANONICAL_ETH_ADDRESS_RE,
  normalizeEthereumAddress,
  isValidEthereumAddress,
  resolveTradeHistoryPath,
} = require('../../scripts/oneoff/lib/eth-address.js');

const DATASET_REL = 'data/pepe-buyer-list/v2.json';
const CACHE_DIR_REL = 'data/trade-history';

describe('canonical Ethereum address validation (acceptance correction A)', function () {
  let buyers;

  before(function () {
    buyers = JSON.parse(fs.readFileSync(path.join(ROOT, DATASET_REL), 'utf8')).buyers;
    expect(buyers.length, 'dataset must contain buyers').to.be.above(0);
  });

  describe('P0 regression: every committed buyer address is admitted', function () {
    it('admits all buyer addresses from the actual dataset', function () {
      let admitted = 0;
      for (const buyer of buyers) {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, buyer.address);
        expect(res.ok, `buyer ${buyer.address} must be admitted`).to.equal(true);
        expect(res.addr).to.equal(buyer.address.toLowerCase());
        admitted += 1;
      }
      expect(admitted).to.equal(buyers.length);
    });

    it('dataset addresses are the canonical 0x-prefixed form the validator admits', function () {
      // The regression only exists if the dataset really carries the
      // prefix — pin the precondition on the committed corpus.
      for (const buyer of buyers) {
        expect(buyer.address, `dataset entry ${buyer.address}`).to.match(/^0x[0-9a-f]{40}$/);
      }
    });

    it('admission survives the exact lowercasing step the collector performs', function () {
      // The S2-F guard ran AFTER toLowerCase() and still failed — the
      // prefix, not casing, was the blocker. Pin that the lowercased
      // dataset form is canonical.
      for (const buyer of buyers) {
        expect(isValidEthereumAddress(buyer.address.toLowerCase())).to.equal(true);
      }
    });
  });

  describe('cache filename and upstream request semantics are preserved', function () {
    it('derives exactly the committed cache filename for every buyer', function () {
      let matched = 0;
      for (const buyer of buyers) {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, buyer.address);
        const expected = path.join(CACHE_DIR_REL, buyer.address.toLowerCase() + '.json');
        expect(res.outPath).to.equal(expected);
        // The committed cache corpus uses the 0x-prefixed convention —
        // every buyer's derived path must name a tracked cache file.
        expect(fs.existsSync(path.join(ROOT, expected)), `${expected} committed`).to.equal(true);
        matched += 1;
      }
      expect(matched).to.equal(buyers.length);
    });

    it('upstream request value equals the lowercased dataset address (Blockscout &address= semantics)', function () {
      for (const buyer of buyers) {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, buyer.address);
        // fetchAllTransfers() embeds `addr` verbatim in the request URL.
        expect(res.addr).to.match(/^0x[0-9a-f]{40}$/);
        expect(res.addr).to.equal(buyer.address.toLowerCase());
      }
    });
  });

  describe('malformed entries are rejected', function () {
    const malformed = [
      ['bare 40-hex without the 0x prefix', '522ae68380ca52b02d3b19042e51e63b805f6cb9'],
      ['39 hex chars', '0x522ae68380ca52b02d3b19042e51e63b805f6cb'],
      ['41 hex chars', '0x522ae68380ca52b02d3b19042e51e63b805f6cb99'],
      ['non-hex characters', '0xzzzae68380ca52b02d3b19042e51e63b805f6cb9'],
      ['empty string', ''],
      ['whitespace only', '   '],
      ['address with internal whitespace', '0x522ae68380ca52b02d3b19042e51e63b805f 6cb9'],
    ];

    for (const [label, value] of malformed) {
      it(`rejects ${label}`, function () {
        expect(isValidEthereumAddress(value), label).to.equal(false);
        expect(normalizeEthereumAddress(value), label).to.equal(null);
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, value);
        expect(res.ok, label).to.equal(false);
        expect(res.reason).to.equal('not-canonical-ethereum-address');
      });
    }

    it('rejects non-string input without throwing', function () {
      for (const value of [null, undefined, 12345, 0, true, {}, ['0x522ae68380ca52b02d3b19042e51e63b805f6cb9'], Buffer.alloc(0)]) {
        expect(() => isValidEthereumAddress(value), String(value)).to.not.throw();
        expect(isValidEthereumAddress(value)).to.equal(false);
      }
    });

    it('admits EIP-55 mixed-case input after lowercasing (display-only checksum)', function () {
      const mixed = '0x522AE68380CA52B02D3B19042E51E63B805F6CB9';
      const res = resolveTradeHistoryPath(CACHE_DIR_REL, mixed);
      expect(res.ok).to.equal(true);
      expect(res.addr).to.equal(mixed.toLowerCase());
    });

    it('normalizes an uppercase 0X prefix via the historic toLowerCase() step', function () {
      // The collector lowercased list entries before any validation in
      // the pre-S2-F data plane; validation must not be stricter than
      // that for a value that lowercases into canonical form.
      const res = resolveTradeHistoryPath(CACHE_DIR_REL, '0X522ae68380ca52b02d3b19042e51e63b805f6cb9');
      expect(res.ok).to.equal(true);
      expect(res.addr).to.equal('0x522ae68380ca52b02d3b19042e51e63b805f6cb9');
    });
  });

  describe('path traversal payloads are rejected', function () {
    const traversal = [
      ['relative parent traversal', '../state.json'],
      ['deep parent traversal', '../../package.json'],
      ['traversal fused to an address-like prefix', '0x522ae68380ca52b02d3b19042e51e63b805f6cb9/../../../etc/passwd'],
      ['traversal after a valid-shaped prefix', '0x522ae68380ca52b02d3b19042e51e63b805f6cb9/../secret.json'],
      ['absolute path', '/etc/passwd'],
      ['backslash traversal (windows-style)', '0x522ae68380ca52b02d3b19042e51e63b805f6cb9\\..\\..\\x'],
      ['NUL byte injection', '0x522ae68380ca52b02d3b19042e51e63b805f6cb9\u0000.json'],
      ['percent-encoded slash', '0x522ae68380ca52b02d3b19042e51e63b805f6cb9%2f..%2f..%2fetc'],
      ['dot-dot segment', '..'],
      ['directory-qualified entry', 'subdir/0x522ae68380ca52b02d3b19042e51e63b805f6cb9'],
    ];

    for (const [label, value] of traversal) {
      it(`refuses ${label}`, function () {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, value);
        expect(res.ok, label).to.equal(false);
        expect(res.outPath, 'no path may be derived for a refused entry').to.equal(undefined);
      });
    }

    it('resolved output path stays inside the cache directory for every admitted buyer', function () {
      const baseResolved = path.resolve(ROOT, CACHE_DIR_REL) + path.sep;
      for (const buyer of buyers) {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, buyer.address);
        expect(path.resolve(res.outPath).startsWith(baseResolved)).to.equal(true);
      }
    });

    it('derived filename is always basename(addr + ".json") with no separator component', function () {
      // The entry is the only attacker-controlled component; for every
      // admitted entry the derived basename must be exactly the
      // canonical address plus the committed ".json" suffix.
      for (const buyer of buyers) {
        const res = resolveTradeHistoryPath(CACHE_DIR_REL, buyer.address);
        expect(res.ok).to.equal(true);
        expect(path.basename(res.outPath)).to.equal(res.addr + '.json');
        expect(path.basename(res.outPath)).to.not.match(/[/\\]/);
      }
    });
  });

  describe('validator surface', function () {
    it('exports the canonical regex matching every dataset address', function () {
      for (const buyer of buyers) {
        expect(CANONICAL_ETH_ADDRESS_RE.test(buyer.address.toLowerCase())).to.equal(true);
      }
    });

    it('canonical regex is stricter than the broken S2-F guard for the dataset', function () {
      // Document the regression shape: the old guard matched NONE of the
      // committed addresses; the canonical form matches ALL of them.
      const oldGuardMatches = buyers.filter((b) => /^[0-9a-f]{40}$/.test(b.address.toLowerCase())).length;
      const canonicalMatches = buyers.filter((b) => CANONICAL_ETH_ADDRESS_RE.test(b.address.toLowerCase())).length;
      expect(oldGuardMatches).to.equal(0);
      expect(canonicalMatches).to.equal(buyers.length);
    });
  });
});

'use strict';

/**
 * Freeze-record validation (WP-01S-F2 C1 / RI-01).
 *
 * The prospective collector's preregistration record
 * (data/prospective/freeze-hashes.txt) pins the SHA-256 of every
 * mandatory research input at the freeze date. Before WP-01S-F2 the
 * collector tolerated ANY existing record (EEXIST → "already recorded;
 * leaving untouched") without ever parsing it — an empty, truncated or
 * tampered record was accepted as canonical.
 *
 * This module parses and validates the record against the intended
 * frozen inputs:
 *
 *   - Grammar: comment lines ('# ...'), blank lines, hash lines
 *     ('<64-hex>  <path>', two-space separator, matching the sha256sum
 *     convention the record was created with) and MISSING lines. Any
 *     other line is malformed.
 *   - Mandatory inputs: every file on the required list must be
 *     recorded exactly once with a hash — MISSING entries and duplicate
 *     records are rejected.
 *   - Content binding: each recorded hash must equal the CURRENT hash
 *     of the frozen input; a mismatch means the file changed after the
 *     freeze and the run must not proceed (the caller quarantines).
 *
 * The record itself is never modified here — validation is read-only;
 * the caller owns quarantine and failure semantics.
 */

const crypto = require('node:crypto');

const HASH_LINE_RE = /^([0-9a-f]{64})  (.+)$/;
const MISSING_LINE_RE = /^MISSING  (.+)$/;

function parseFreezeRecord(raw) {
  const records = [];
  const missing = [];
  const malformed = [];
  const comments = [];
  const lines = String(raw).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (line === '') continue;
    if (line.startsWith('#')) { comments.push(line); continue; }
    const hashMatch = HASH_LINE_RE.exec(line);
    if (hashMatch) {
      records.push({ hash: hashMatch[1], path: hashMatch[2], lineNo: i + 1 });
      continue;
    }
    const missingMatch = MISSING_LINE_RE.exec(line);
    if (missingMatch) {
      missing.push({ path: missingMatch[1], lineNo: i + 1 });
      continue;
    }
    malformed.push({ line: line, lineNo: i + 1 });
  }
  return { records, missing, malformed, comments };
}

/**
 * Validate a parsed freeze record against the intended frozen inputs.
 *
 * requiredFiles: array of repo-relative paths that MUST be pinned.
 * currentHash:   function(path) -> string|null (current SHA-256 of the
 *                input, or null when the file is absent on disk).
 *
 * Returns { ok: true } or { ok: false, errors: [...] } — errors are
 * human-readable and reference line numbers, never file content that
 * could leak research data.
 */
function validateFreezeRecord(parsed, { requiredFiles, currentHash }) {
  const errors = [];
  const byPath = new Map();
  for (const rec of parsed.records) {
    if (byPath.has(rec.path)) {
      errors.push(`duplicate hash record for ${rec.path} (lines ${byPath.get(rec.path).lineNo} and ${rec.lineNo})`);
    } else {
      byPath.set(rec.path, rec);
    }
  }
  for (const m of parsed.missing) {
    errors.push(`MISSING entry in freeze record: ${m.path} (line ${m.lineNo}) — a mandatory input was never hashed`);
  }
  for (const m of parsed.malformed) {
    errors.push(`malformed freeze-record line ${m.lineNo} (expected '<sha256>  <path>', '# comment' or 'MISSING  <path>')`);
  }
  for (const required of requiredFiles) {
    const rec = byPath.get(required);
    if (!rec) {
      errors.push(`mandatory research input not pinned in the freeze record: ${required}`);
      continue;
    }
    const nowHash = currentHash(required);
    if (nowHash === null) {
      errors.push(`frozen input ${required} is absent on disk but the freeze record pins it (line ${rec.lineNo})`);
    } else if (nowHash !== rec.hash) {
      errors.push(
        `frozen input ${required} changed after the freeze ` +
        `(recorded ${rec.hash.slice(0, 12)}… at line ${rec.lineNo}, current ${nowHash.slice(0, 12)}…)`
      );
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

module.exports = {
  HASH_LINE_RE,
  MISSING_LINE_RE,
  parseFreezeRecord,
  validateFreezeRecord,
  sha256Hex,
};

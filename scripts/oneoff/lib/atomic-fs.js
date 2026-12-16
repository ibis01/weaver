'use strict';

/**
 * Hardened filesystem helpers for one-off research scripts (WP-01S-F S2-F).
 *
 * Shared by scripts/oneoff/{prospective-collect,pull-treatment-trade-history}.js
 * to remove the CodeQL high-severity findings (js/file-system-race,
 * CWE-367) at their write sites:
 *
 *   - atomicWriteFileSync: write-to-temp + rename(2). Readers never see a
 *     torn or partial file, and the target is replaced atomically instead
 *     of being written through a check-then-use window. The temp file is
 *     created with O_CREAT|O_EXCL (mode 0600) in the SAME directory as the
 *     target, so rename stays on one filesystem and a pre-planted symlink
 *     or regular file at the temp path can never be followed.
 *   - readTextFileOrNull: existence-free read — replaces the
 *     existsSync()+readFileSync() pair (the check-then-use pattern the
 *     race finding is anchored on) with an ENOENT-tolerant read that has
 *     identical observable behavior.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function atomicWriteFileSync(file, data) {
  const dir = path.dirname(file);
  // Unique, unpredictable temp name in the target directory; O_EXCL
  // creation guarantees we never follow or clobber an existing entry.
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  let fh;
  try {
    fh = fs.openSync(tmp, 'wx', 0o600);
    fs.writeSync(fh, data);
    fs.closeSync(fh);
    fh = undefined;
    fs.renameSync(tmp, file);
  } catch (e) {
    if (fh !== undefined) {
      try { fs.closeSync(fh); } catch (/* already closed */ _) { /* ignore */ }
    }
    try { fs.unlinkSync(tmp); } catch (/* ENOENT */ _) { /* ignore */ }
    throw e;
  }
}

function readTextFileOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * Byte-exact existence-free read (returns a Buffer) — for content that is
 * hashed or otherwise consumed byte-for-byte, where a UTF-8 string
 * round-trip would not be faithful.
 */
function readBufferOrNull(file) {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

module.exports = { atomicWriteFileSync, readTextFileOrNull, readBufferOrNull };

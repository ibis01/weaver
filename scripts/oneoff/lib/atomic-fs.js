'use strict';

/**
 * Hardened filesystem helpers for one-off research scripts (WP-01S-F S2-F,
 * extended by the WP-01S-F acceptance-correction B filesystem-integrity
 * remediations).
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
 *   - readTextFileOrNull / readBufferOrNull: existence-free reads — replace
 *     the existsSync()+readFileSync() pair (the check-then-use pattern the
 *     race finding is anchored on) with ENOENT-tolerant reads that have
 *     identical observable behavior (the buffer variant is byte-exact for
 *     content that is hashed or otherwise consumed byte-for-byte).
 *
 * Acceptance-correction B additions (filesystem integrity):
 *   - writeAllSync: fs.writeSync may perform a partial write; loop until
 *     the payload is fully written so append-only records are never
 *     silently truncated mid-line.
 *   - atomicCreateExclusiveSync: crash-consistent exclusive-create —
 *     payload is written to a unique O_EXCL temp file, fsynced, then
 *     link(2)-ed into place. link(2) is an atomic never-clobber
 *     exclusive create, so a reader observes either nothing or the
 *     complete record: a crash mid-creation can no longer leave a torn
 *     freeze record that a later run would accept as canonical.
 *   - openAppendOnlySync: append handle with O_NOFOLLOW — a symlink
 *     planted at the target path yields ELOOP instead of redirecting
 *     research output (CWE-59). Falls back to plain O_APPEND semantics
 *     on platforms without O_NOFOLLOW.
 *   - acquireFileLockSync / release: O_EXCL run lock with stale-lock
 *     takeover, so concurrent collector invocations serialize instead
 *     of interleaving state read-modify-write cycles and duplicating
 *     appends.
 *   - Temp-file cleanup ownership (B3): every helper unlinks ONLY a temp
 *     file that THIS invocation actually created (creation flag checked
 *     before cleanup) — a failed O_EXCL open never deletes an entry
 *     planted by a concurrent process, and the run lock is unlinked only
 *     when its content still carries this invocation's token.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const O_NOFOLLOW = (fs.constants && fs.constants.O_NOFOLLOW !== undefined) ? fs.constants.O_NOFOLLOW : 0;

function uniqueTempPath(file) {
  // Unique, unpredictable temp name in the target directory; O_EXCL
  // creation guarantees we never follow or clobber an existing entry.
  return path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
}

function writeAllSync(fh, data) {
  // fs.writeSync is allowed to write fewer bytes than requested; loop
  // until the buffer is fully written (guarded against a pathological 0).
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  let offset = 0;
  while (offset < buf.length) {
    const written = fs.writeSync(fh, buf, offset, buf.length - offset);
    if (!Number.isFinite(written) || written <= 0) {
      throw new Error(`writeSync made no progress (offset ${offset}/${buf.length})`);
    }
    offset += written;
  }
}

function atomicWriteFileSync(file, data) {
  const tmp = uniqueTempPath(file);
  let fh;
  let created = false; // B3: cleanup may only touch a file THIS call created
  try {
    fh = fs.openSync(tmp, 'wx', 0o600);
    created = true;
    writeAllSync(fh, data);
    fs.closeSync(fh);
    fh = undefined;
    fs.renameSync(tmp, file);
  } catch (e) {
    if (fh !== undefined) {
      try { fs.closeSync(fh); } catch (/* already closed */ _) { /* ignore */ }
    }
    if (created) {
      try { fs.unlinkSync(tmp); } catch (/* ENOENT */ _) { /* ignore */ }
    }
    throw e;
  }
}

/**
 * Crash-consistent exclusive-create (acceptance-correction B2).
 *
 * The payload becomes visible at `file` in ONE atomic step (link(2) of a
 * fully written, fsynced temp file): concurrent invocations get EEXIST
 * and never clobber, and a crash can never leave a partial record that
 * a later run would accept as complete. link(2) also refuses to fire
 * through a symlink planted at the target path.
 */
function atomicCreateExclusiveSync(file, data) {
  const tmp = uniqueTempPath(file);
  let fh;
  let created = false; // B3: cleanup may only touch a file THIS call created
  try {
    fh = fs.openSync(tmp, 'wx', 0o600);
    created = true;
    writeAllSync(fh, data);
    fs.fsyncSync(fh); // payload durable before the name exists
    fs.closeSync(fh);
    fh = undefined;
    fs.linkSync(tmp, file); // atomic exclusive-create; EEXIST never clobbers
  } catch (e) {
    if (fh !== undefined) {
      try { fs.closeSync(fh); } catch (/* already closed */ _) { /* ignore */ }
    }
    if (created) {
      try { fs.unlinkSync(tmp); } catch (/* ENOENT */ _) { /* ignore */ }
    }
    throw e;
  }
  try { fs.unlinkSync(tmp); } catch (/* ENOENT */ _) { /* ignore */ }
}

/**
 * Append-only handle for research output (acceptance-correction B4).
 *
 * O_NOFOLLOW makes a symlink planted at `file` fail with ELOOP instead
 * of silently redirecting the append; on platforms without O_NOFOLLOW
 * the flag resolves to 0 and plain append semantics are kept. The file
 * is created (mode 0600) when missing — no check-then-open window.
 */
function openAppendOnlySync(file) {
  const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | O_NOFOLLOW;
  return fs.openSync(file, flags, 0o600);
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

const DEFAULT_LOCK_STALE_MS = 2 * 60 * 60 * 1000; // 2h — collector runs take minutes

/**
 * Inter-process run lock (acceptance-correction B1).
 *
 * Exclusive-create lockfile carrying a per-invocation token. A concurrent
 * invocation fails closed with an actionable ELOCKED error instead of
 * interleaving state read-modify-write cycles or double-appending; a
 * lock older than `staleMs` (crashed run) is taken over by racing the
 * exclusive create again. release() removes the lockfile ONLY when its
 * content still carries this invocation's token — never a lock (fresh
 * or taken over) owned by another run.
 */
function acquireFileLockSync(lockPath, { staleMs = DEFAULT_LOCK_STALE_MS } = {}) {
  const token = process.pid + '.' + crypto.randomBytes(6).toString('hex');
  const payload = JSON.stringify({ token, pid: process.pid, host: os.hostname(), acquiredAt: new Date().toISOString() }) + '\n';

  const tryCreate = () => {
    try {
      fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
      return true;
    } catch (e) {
      if (e && e.code === 'EEXIST') return false;
      throw e;
    }
  };

  if (!tryCreate()) {
    let age = Infinity;
    try {
      age = Date.now() - fs.statSync(lockPath).mtimeMs;
    } catch (/* vanished */ _) { /* treat as fresh below */ }
    if (age <= staleMs) {
      const err = new Error(
        'another run holds the lock ' + lockPath +
        ' (age ' + Math.max(0, Math.round(age / 60000)) + ' min); refusing to start a concurrent run'
      );
      err.code = 'ELOCKED';
      throw err;
    }
    // Stale lock (crashed invocation): break it, then race the exclusive
    // create again — losing that race still fails closed.
    try { fs.unlinkSync(lockPath); } catch (/* gone */ _) { /* ignore */ }
    if (!tryCreate()) {
      const err = new Error('another run holds the lock ' + lockPath + ' (stale takeover lost the race)');
      err.code = 'ELOCKED';
      throw err;
    }
  }

  return function release() {
    // B3 ownership discipline: only remove the lock if THIS invocation
    // still owns it — never unlink a lock taken by another run.
    try {
      const current = fs.readFileSync(lockPath, 'utf8');
      if (current.includes(token)) fs.unlinkSync(lockPath);
    } catch (/* already gone */ _) { /* ignore */ }
  };
}

module.exports = {
  atomicWriteFileSync,
  atomicCreateExclusiveSync,
  openAppendOnlySync,
  writeAllSync,
  acquireFileLockSync,
  readTextFileOrNull,
  readBufferOrNull,
};

'use strict';

/**
 * Hardened filesystem helpers for one-off research scripts.
 *
 * History of the guarantees in this module:
 *
 *   WP-01S-F S2-F: atomic write-to-temp + rename(2) writes and
 *   existence-free reads removing the CWE-367 check-then-use findings.
 *
 *   WP-01S-F acceptance-correction B: crash-consistent exclusive-create
 *   (freeze records), partial-write-safe writes, symlink-safe appends,
 *   an inter-process run lock, and temp-file cleanup ownership (cleanup
 *   may only touch entries THIS invocation created).
 *
 *   WP-01S-F2 (this revision) — closes the independently verified
 *   findings F01 / F05 / F06:
 *
 *   B1 (F01): the lock's age-based stale takeover is REMOVED. "The lock
 *   is older than N hours" is not proof that the owner is dead — a
 *   long-running collector exceeds any fixed window, and the old
 *   stat→unlink→recreate sequence raced between concurrent processes.
 *   Acquisition is now strictly fail-closed: an existing lock is never
 *   unlinked by the acquirer. Stale-lock recovery is OPERATOR-ASSISTED
 *   and documented in the ELOCKED diagnostic (verify the owning process
 *   is really gone, then remove the lockfile by hand and rerun). PID
 *   existence alone is never used as proof of ownership (a recycled PID
 *   or a different host would defeat it); the diagnostic is informational.
 *
 *   B3 (F05): durability-critical operations synchronize the payload
 *   BEFORE the name becomes visible and the parent DIRECTORY entry
 *   afterwards (fsync of an O_DIRECTORY handle, best-effort with a
 *   documented platform contract). Atomic VISIBILITY (rename/link) and
 *   crash DURABILITY (fsync) are separate guarantees and are now both
 *   implemented; see the per-function notes for exactly what is and is
 *   not claimed. Durability against POWER LOSS is claimed only where
 *   both the file and the directory fsync succeed; on filesystems where
 *   directory fsync fails (documented, e.g. some FUSE/network mounts)
 *   the guarantee degrades to application-crash durability, and callers
 *   receive the fsyncDirSync result so they can refuse to claim more.
 *
 *   B4 (F06): required filesystem protections no longer degrade
 *   silently. A platform without O_NOFOLLOW now fails closed on
 *   symlink-unsafe appends (EUNSUPPORTED) instead of silently writing
 *   through a planted symlink. validateRealDirectorySync() validates the
 *   output-directory trust boundary (every path component must be a
 *   real directory, never a symlink) before collectors write research
 *   state, and temp-file cleanup still unlinks only entries this
 *   invocation actually created.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const O_NOFOLLOW = (fs.constants && fs.constants.O_NOFOLLOW !== undefined) ? fs.constants.O_NOFOLLOW : undefined;
const O_DIRECTORY = (fs.constants && fs.constants.O_DIRECTORY !== undefined) ? fs.constants.O_DIRECTORY : 0;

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

/**
 * Best-effort parent-directory fsync (B3/F05).
 *
 * Returns true when the directory entry was synchronized, false when the
 * platform/filesystem refused (EINVAL/ENOTSUP/EROFS — e.g. some FUSE,
 * network or virtual filesystems). Callers that make power-loss
 * durability claims MUST consult the return value; visibility guarantees
 * (rename/link atomicity) do not depend on it.
 */
function fsyncDirSync(dir) {
  let fh;
  try {
    fh = fs.openSync(dir, fs.constants.O_RDONLY | O_DIRECTORY);
  } catch (e) {
    return false;
  }
  try {
    fs.fsyncSync(fh);
    return true;
  } catch (e) {
    return false;
  } finally {
    try { fs.closeSync(fh); } catch (/* already closed */ _) { /* ignore */ }
  }
}

/**
 * Atomic replace (rename(2)) with crash-durable payload (B3/F05).
 *
 * Guarantees, in order:
 *   1. Atomic visibility: the payload is fully written to a unique
 *      O_EXCL temp file in the SAME directory, fsynced, then renamed.
 *      Readers observe either the old or the new content, never a torn
 *      file; a pre-planted symlink/regular file at the temp path can
 *      never be followed (open would fail EEXIST, not follow).
 *   2. Payload durability: fsync before rename — a crash after rename
 *      can no longer observe an empty/short file behind the name.
 *   3. Name durability: the parent directory entry is fsynced after
 *      rename (best-effort; see fsyncDirSync). The caller can consult
 *      the returned { dirFsync } to decide what it may claim.
 */
function atomicWriteFileSync(file, data) {
  const tmp = uniqueTempPath(file);
  let fh;
  let created = false; // B3: cleanup may only touch a file THIS call created
  try {
    fh = fs.openSync(tmp, 'wx', 0o600);
    created = true;
    writeAllSync(fh, data);
    fs.fsyncSync(fh); // payload durable before the name is replaced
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
  return { dirFsync: fsyncDirSync(path.dirname(file)) };
}

/**
 * Crash-consistent exclusive-create.
 *
 * The payload becomes visible at `file` in ONE atomic step (link(2) of a
 * fully written, fsynced temp file): concurrent invocations get EEXIST
 * and never clobber, and a crash can never leave a partial record that
 * a later run would accept as complete. link(2) also refuses to fire
 * through a symlink planted at the target path. The parent directory
 * entry is fsynced after the link (best-effort; see fsyncDirSync).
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
  return { dirFsync: fsyncDirSync(path.dirname(file)) };
}

/**
 * Append-only handle for research output (B4/F06 — fail closed).
 *
 * O_NOFOLLOW makes a symlink planted at `file` fail with ELOOP instead
 * of silently redirecting the append (CWE-59). WP-01S-F2: a platform
 * WITHOUT O_NOFOLLOW no longer falls back to plain append semantics —
 * that fallback silently wrote through a planted symlink, so it now
 * fails closed with EUNSUPPORTED and an explicit diagnostic. The file
 * is created (mode 0600) when missing — no check-then-open window.
 */
function openAppendOnlySync(file) {
  if (O_NOFOLLOW === undefined) {
    const err = new Error(
      'symlink-safe append requires O_NOFOLLOW, which this platform does not ' +
      'expose (fs.constants.O_NOFOLLOW missing). Research output must not be ' +
      'appended without symlink protection on this platform.'
    );
    err.code = 'EUNSUPPORTED';
    throw err;
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | O_NOFOLLOW;
  return fs.openSync(file, flags, 0o600);
}

/**
 * Output-directory trust-boundary validation (B4/F06).
 *
 * Walks every component of `dir` from the filesystem root down and
 * requires each EXISTING component to be a real directory (lstat, so a
 * symlink is detected as a symlink even though stat would follow it).
 * A symlink planted anywhere between the root and the output directory
 * (e.g. data -> /tmp/attacker) makes research writes land outside the
 * trust boundary — that now fails closed with ETRUST instead of
 * silently writing through the redirect.
 *
 * Missing components are allowed (the caller mkdirSyncs the tree first,
 * or passes { requireExists: true } to forbid them).
 */
function validateRealDirectorySync(dir, { requireExists = false } = {}) {
  const abs = path.resolve(dir);
  const parts = abs.split(path.sep).filter((p) => p !== '');
  let probe = abs.startsWith(path.sep) ? path.sep : '';
  for (const part of parts) {
    probe = path.join(probe, part);
    let st;
    try {
      st = fs.lstatSync(probe);
    } catch (e) {
      if (e && e.code === 'ENOENT') {
        if (requireExists) {
          const err = new Error(`output directory component does not exist: ${probe}`);
          err.code = 'ENOENT';
          throw err;
        }
        continue; // not yet created — nothing to misdirect
      }
      throw e;
    }
    if (st.isSymbolicLink()) {
      const err = new Error(
        `trust-boundary violation: path component ${probe} is a symlink; ` +
        'research output must live under real directories only'
      );
      err.code = 'ETRUST';
      throw err;
    }
    if (!st.isDirectory()) {
      const err = new Error(
        `trust-boundary violation: path component ${probe} is not a directory (${st.isFile() ? 'regular file' : 'other'})`
      );
      err.code = 'ETRUST';
      throw err;
    }
  }
  return abs;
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

/**
 * STRICT UTF-8 decode (WP-01S-F2 independent-acceptance correction,
 * finding R2 — JSONL integrity).
 *
 * Buffer.prototype.toString('utf8') silently replaces every invalid
 * byte sequence with U+FFFD: corrupt evidence would be (a) accepted as
 * if it were text and (b) permanently mangled by any subsequent
 * round-trip — including the quarantine copy that must preserve the
 * original bytes. TextDecoder with fatal:true rejects the FIRST invalid
 * sequence instead, so callers can fail closed while still holding the
 * untouched Buffer for byte-exact preservation.
 *
 * Throws a TypeError on invalid UTF-8; returns the decoded string on
 * success.
 */
function strictUtf8Decode(buf) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return decoder.decode(buf);
}

function lockPayload(token) {
  // Ownership identity = cryptographic token; pid/host/time are DIAGNOSTIC
  // metadata only. They are never used to decide liveness: PID reuse and
  // multi-host shared filesystems make pid-based takeover unsound (F01).
  return JSON.stringify({
    schema: 'weaver-run-lock/v2',
    token,
    pid: process.pid,
    host: os.hostname(),
    acquiredAt: new Date().toISOString(),
  }) + '\n';
}

function readLockOwner(lockPath) {
  const raw = readTextFileOrNull(lockPath);
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw);
    return {
      pid: typeof parsed.pid === 'number' ? parsed.pid : null,
      host: typeof parsed.host === 'string' ? parsed.host : null,
      acquiredAt: typeof parsed.acquiredAt === 'string' ? parsed.acquiredAt : null,
      schema: typeof parsed.schema === 'string' ? parsed.schema : null,
    };
  } catch (e) {
    return null; // unparsable lock content — still never unlinked
  }
}

/**
 * Inter-process run lock (B1/F01 — fail-closed, operator-assisted
 * recovery).
 *
 * Exclusive-create lockfile (O_CREAT|O_EXCL, mode 0600) carrying a
 * per-invocation cryptographic token plus diagnostic metadata. A
 * concurrent invocation FAILS CLOSED with an ELOCKED error naming the
 * lock owner and the exact recovery procedure; the acquirer NEVER
 * unlinks or overwrites an existing lock. There is no elapsed-time
 * ownership expiration: a collector that legitimately runs longer than
 * any fixed window can no longer have its ACTIVE lock destroyed by a
 * second process, and two processes racing on a crashed run's lock can
 * no longer interleave unlink/recreate cycles (only the operator's
 * verified unlink breaks a stale lock).
 *
 * Recovery procedure (surfaced verbatim in the ELOCKED message):
 *   1. Read the owner block from the error (pid/host/acquiredAt).
 *   2. Verify the owning process is really gone — e.g. `ps -p <pid>`
 *      on <host> — remembering that a PID may have been recycled and
 *      that elapsed time alone proves nothing.
 *   3. Only after verification, remove the lockfile by hand
 *      (`rm <lockPath>`) and rerun the collector.
 *
 * release() removes the lockfile ONLY when its content still carries
 * this invocation's token — never a lock owned by another run.
 *
 * Platform assumption: exclusive create relies on O_CREAT|O_EXCL
 * semantics (POSIX; local filesystems). On a shared filesystem without
 * coherent O_EXCL, serialize at a lower layer instead — the lock must
 * live on a filesystem where O_EXCL is honored.
 */
function acquireFileLockSync(lockPath, options = {}) {
  if (options && options.staleMs !== undefined) {
    // WP-01S-F2 B1: elapsed-time takeover was the verified defect F01.
    // Refuse to let a caller reintroduce it through the options bag.
    const err = new TypeError(
      'acquireFileLockSync: staleMs is no longer supported — lock ownership ' +
      'never expires by elapsed time (WP-01S-F2 B1). Stale-lock recovery is ' +
      'operator-assisted: verify the owner is gone, delete the lockfile, rerun.'
    );
    throw err;
  }

  const token = process.pid + '.' + crypto.randomBytes(6).toString('hex');
  const payload = lockPayload(token);

  try {
    fs.writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e && e.code === 'EEXIST') {
      const owner = readLockOwner(lockPath);
      const ownerDesc = owner
        ? `pid=${owner.pid} host=${owner.host} acquiredAt=${owner.acquiredAt} schema=${owner.schema}`
        : 'unreadable/unparsable lock content';
      const err = new Error(
        'another run holds the lock ' + lockPath + ' (' + ownerDesc + ')\n' +
        '  Fail-closed: this invocation did NOT touch the existing lock.\n' +
        '  Recovery (operator-assisted, WP-01S-F2 B1):\n' +
        '    1. verify the owning process is really gone (e.g. `ps -p ' +
        (owner && owner.pid !== null ? owner.pid : '<pid-from-lock>') +
        '` on ' + (owner && owner.host ? owner.host : '<lock-host>') +
        '); a recycled PID or elapsed time alone is NOT proof of ownership;\n' +
        '    2. only then remove the lockfile by hand (`rm ' + lockPath + '`);\n' +
        '    3. rerun the collector.'
      );
      err.code = 'ELOCKED';
      err.owner = owner;
      throw err;
    }
    throw e;
  }

  const release = function release() {
    // Ownership discipline: only remove the lock if THIS invocation
    // still owns it — never unlink a lock taken by another run.
    try {
      const current = fs.readFileSync(lockPath, 'utf8');
      if (current.includes(token)) fs.unlinkSync(lockPath);
    } catch (/* already gone */ _) { /* ignore */ }
  };
  release.token = token;
  return release;
}

module.exports = {
  atomicWriteFileSync,
  atomicCreateExclusiveSync,
  openAppendOnlySync,
  writeAllSync,
  acquireFileLockSync,
  fsyncDirSync,
  validateRealDirectorySync,
  readTextFileOrNull,
  readBufferOrNull,
  strictUtf8Decode,
};

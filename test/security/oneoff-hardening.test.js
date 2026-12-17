'use strict';

/**
 * WP-01S-F S2-F regression tests + acceptance-correction B filesystem
 * integrity tests for the one-off research scripts.
 *
 * The one-off scripts self-execute (main() runs on require) and hit the
 * network, so they cannot be required in tests. Three layers are
 * asserted:
 *
 *   1. Behavioral tests of the shared hardened-fs helper
 *      (scripts/oneoff/lib/atomic-fs.js) — real filesystem behavior in
 *      tmpdirs: atomic writes, exclusive-create crash consistency,
 *      symlink-safe appends, run-lock serialization, temp-cleanup
 *      ownership, and deterministic failure handling under BOTH
 *      privileged and unprivileged execution (permission-derived
 *      failures are never relied on when running as root — an injected
 *      EIO is used instead, and the chmod variant skips with an
 *      explicit, deterministic skip marker).
 *   2. Behavioral tests of the canonical Ethereum address validator
 *      against the committed dataset live in
 *      test/security/eth-address-validation.test.js (executed code, not
 *      source-text assertions).
 *   3. Source-level assertions pinning each remediation in the patched
 *      scripts (no fixed /tmp paths, crash-consistent exclusive-create
 *      freeze record, atomic state/cache writes, existence-free reads,
 *      symlink-safe appends, run lock, canonical address validation
 *      before path construction).
 */

const { expect } = require('chai');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const {
  atomicWriteFileSync,
  atomicCreateExclusiveSync,
  openAppendOnlySync,
  writeAllSync,
  acquireFileLockSync,
  readTextFileOrNull,
} = require('../../scripts/oneoff/lib/atomic-fs.js');

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// B5: permission-derived failures are not observable when running as
// root (root ignores DAC bits), so tests must never depend on them for
// failure injection. Detect privileged execution deterministically.
const isPrivileged = typeof process.getuid === 'function' && process.getuid() === 0;

describe('oneoff script hardening (S2-F + acceptance correction B)', function () {
  describe('atomic-fs helper behavior', function () {
    let dir;

    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-fs-test-'));
    });

    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('creates the target file with the exact payload', function () {
      const p = path.join(dir, 'out.json');
      atomicWriteFileSync(p, '{"a":1}');
      expect(fs.readFileSync(p, 'utf8')).to.equal('{"a":1}');
    });

    it('atomically replaces existing content (no append, no partial)', function () {
      const p = path.join(dir, 'state.json');
      atomicWriteFileSync(p, 'first');
      atomicWriteFileSync(p, 'second-version');
      expect(fs.readFileSync(p, 'utf8')).to.equal('second-version');
    });

    it('leaves no temp files behind after success', function () {
      const p = path.join(dir, 'state.json');
      atomicWriteFileSync(p, 'data');
      const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
      expect(leftovers).to.deep.equal([]);
    });

    it('cleans up its own temp file when the write fails (failure injected, works under root too)', function () {
      // B5: the failure is injected into fs.writeSync instead of relying
      // on chmod, because root ignores permission bits — this stays
      // deterministic under privileged AND unprivileged execution.
      const p = path.join(dir, 'state.json');
      const realWriteSync = fs.writeSync;
      let injected = false;
      fs.writeSync = function patched(fh, buf, off, len) {
        injected = true;
        throw Object.assign(new Error('EIO injected by test'), { code: 'EIO' });
      };
      try {
        expect(() => atomicWriteFileSync(p, 'data')).to.throw('EIO injected by test');
        expect(injected).to.equal(true);
      } finally {
        fs.writeSync = realWriteSync;
      }
      const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
      expect(leftovers).to.deep.equal([]);
      expect(fs.existsSync(p)).to.equal(false);
    });

    it('permission-based write failure (deterministic skip marker under privileged execution)', function () {
      // B5: chmod-derived failures are valid ONLY when unprivileged.
      // The skip is explicit and reported, never a silent pass, so the
      // suite outcome is identical on every runner.
      if (isPrivileged) {
        this.skip();
      }
      const sub = path.join(dir, 'ro');
      fs.mkdirSync(sub);
      const p = path.join(sub, 'state.json');
      fs.chmodSync(sub, 0o500);
      try {
        expect(() => atomicWriteFileSync(p, 'data')).to.throw();
      } finally {
        fs.chmodSync(sub, 0o700);
      }
      const leftovers = fs.readdirSync(sub).filter((n) => n.endsWith('.tmp'));
      expect(leftovers).to.deep.equal([]);
    });

    it('B3: never unlinks a temp path it did not successfully create (EEXIST at the temp path)', function () {
      // Simulate a concurrent invocation that owns the temp path: pin
      // the random suffix, pre-plant the exact temp file, then observe
      // that the failed O_EXCL open does NOT delete the other owner's
      // file (the old cleanup unlinked unconditionally in its catch).
      const pinned = 'cafebabe1234';
      const realRandomBytes = crypto.randomBytes;
      crypto.randomBytes = function patched(n) {
        return Buffer.from(pinned, 'hex').subarray(0, n);
      };
      const target = path.join(dir, 'state.json');
      const othersTmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${pinned}.tmp`);
      try {
        fs.writeFileSync(othersTmp, 'owned-by-other-invocation');
        expect(() => atomicWriteFileSync(target, 'mine')).to.throw();
        // The other invocation's file must survive untouched…
        expect(fs.readFileSync(othersTmp, 'utf8')).to.equal('owned-by-other-invocation');
        // …and the target must not have been created.
        expect(fs.existsSync(target)).to.equal(false);
      } finally {
        crypto.randomBytes = realRandomBytes;
        if (fs.existsSync(othersTmp)) fs.unlinkSync(othersTmp);
      }
    });

    it('refuses to follow a pre-planted symlink at the target path (O_EXCL)', function () {
      // The rename must replace the symlink itself, never write through it
      // onto the victim. Each path is touched by exactly one operation per
      // phase (no check-then-use shape for the file-system-race query).
      const victim = path.join(dir, 'victim.txt');
      fs.writeFileSync(victim, 'precious');
      const p = path.join(dir, 'link.json');
      fs.symlinkSync(victim, p);
      atomicWriteFileSync(p, 'new');
      expect(fs.lstatSync(p).isSymbolicLink()).to.equal(false);
      expect(fs.statSync(victim).size).to.equal(Buffer.byteLength('precious'));
    });

    it('lands the new content at the target path after an atomic replace', function () {
      const p = path.join(dir, 'content.json');
      atomicWriteFileSync(p, 'new');
      expect(fs.readFileSync(p, 'utf8')).to.equal('new');
    });

    it('readTextFileOrNull returns null for a missing file', function () {
      expect(readTextFileOrNull(path.join(dir, 'missing.json'))).to.equal(null);
    });

    it('readTextFileOrNull returns content for an existing file', function () {
      const p = path.join(dir, 'present.json');
      fs.writeFileSync(p, 'here');
      expect(readTextFileOrNull(p)).to.equal('here');
    });

    it('readTextFileOrNull rethrows non-ENOENT errors', function () {
      const dirFile = path.join(dir, 'actually-a-dir');
      fs.mkdirSync(dirFile);
      expect(() => readTextFileOrNull(dirFile)).to.throw();
    });
  });

  describe('writeAllSync (B1 partial-write protection)', function () {
    let dir;
    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writeall-test-'));
    });
    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('writes string payloads fully (single record, byte-exact)', function () {
      const p = path.join(dir, 'out.jsonl');
      const payload = '{"txHash":"0xabc"}\n';
      const fh = fs.openSync(p, 'w+');
      try {
        writeAllSync(fh, payload);
        // Read back through the SAME fd — a path-based read after the
        // fd write would model a check-then-use race the suite exists
        // to disprove (CodeQL js/file-system-race).
        const buf = Buffer.alloc(Buffer.byteLength(payload));
        const read = fs.readSync(fh, buf, 0, buf.length, 0);
        expect(read).to.equal(buf.length);
        expect(buf.toString('utf8')).to.equal(payload);
      } finally {
        fs.closeSync(fh);
      }
    });

    it('writes large payloads fully (loop over partial writes)', function () {
      const p = path.join(dir, 'big.bin');
      const payload = Buffer.alloc(5 * 1024 * 1024 + 7);
      for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
      const fh = fs.openSync(p, 'w+');
      try {
        writeAllSync(fh, payload);
        // Same-fd read-back (no path-based use after the fd write).
        const written = Buffer.alloc(payload.length);
        let offset = 0;
        while (offset < written.length) {
          const n = fs.readSync(fh, written, offset, written.length - offset, offset);
          if (n <= 0) break;
          offset += n;
        }
        expect(offset).to.equal(payload.length);
        expect(written.equals(payload)).to.equal(true);
      } finally {
        fs.closeSync(fh);
      }
    });
  });

  describe('atomicCreateExclusiveSync (B2 crash consistency)', function () {
    let dir;
    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'excl-test-'));
    });
    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('creates the record fully written (no torn observation window)', function () {
      const p = path.join(dir, 'freeze-hashes.txt');
      atomicCreateExclusiveSync(p, 'sha256…  file\n');
      expect(fs.readFileSync(p, 'utf8')).to.equal('sha256…  file\n');
      const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
      expect(leftovers).to.deep.equal([]);
    });

    it('refuses EEXIST without clobbering the existing record', function () {
      const p = path.join(dir, 'freeze-hashes.txt');
      atomicCreateExclusiveSync(p, 'original-freeze-record\n');
      expect(() => atomicCreateExclusiveSync(p, 'attacker-record\n')).to.throw(/EEXIST|file already exists/i);
      expect(fs.readFileSync(p, 'utf8')).to.equal('original-freeze-record\n');
      const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
      expect(leftovers).to.deep.equal([]);
    });

    it('refuses to fire through a symlink planted at the target path', function () {
      const victim = path.join(dir, 'victim.txt');
      fs.writeFileSync(victim, 'precious');
      const p = path.join(dir, 'freeze-hashes.txt');
      fs.symlinkSync(victim, p);
      // link(2) onto an existing entry (including a symlink) fails with
      // EEXIST — the planted symlink is never followed, the victim is
      // never touched.
      expect(() => atomicCreateExclusiveSync(p, 'payload\n')).to.throw(/EEXIST|file already exists/i);
      expect(fs.lstatSync(p).isSymbolicLink()).to.equal(true);
      expect(fs.readFileSync(victim, 'utf8')).to.equal('precious');
    });
  });

  describe('openAppendOnlySync (B4 symlink-safe research output)', function () {
    let dir;
    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'append-test-'));
    });
    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('creates the output file when missing and appends records', function () {
      const p = path.join(dir, 'buys.jsonl');
      let fh = openAppendOnlySync(p);
      writeAllSync(fh, 'line-one\n');
      fs.closeSync(fh);
      fh = openAppendOnlySync(p);
      writeAllSync(fh, 'line-two\n');
      fs.closeSync(fh);
      expect(fs.readFileSync(p, 'utf8')).to.equal('line-one\nline-two\n');
    });

    it('refuses to append through a symlink planted at the target (ELOOP)', function () {
      const victim = path.join(dir, 'victim.jsonl');
      fs.writeFileSync(victim, 'precious\n');
      const p = path.join(dir, 'buys.jsonl');
      fs.symlinkSync(victim, p);
      let code = null;
      try {
        openAppendOnlySync(p);
      } catch (e) {
        code = e.code;
      }
      expect(code, 'O_NOFOLLOW must refuse the symlink (ELOOP)').to.equal('ELOOP');
      expect(fs.readFileSync(victim, 'utf8')).to.equal('precious\n');
    });

    it('appends without truncating existing research data', function () {
      const p = path.join(dir, 'buys.jsonl');
      fs.writeFileSync(p, 'historic-line\n');
      const fh = openAppendOnlySync(p);
      writeAllSync(fh, 'new-line\n');
      fs.closeSync(fh);
      expect(fs.readFileSync(p, 'utf8')).to.equal('historic-line\nnew-line\n');
    });
  });

  describe('acquireFileLockSync (B1 concurrent collector serialization)', function () {
    let dir;
    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-test-'));
    });
    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('creates the lock, release() removes it, and re-acquisition succeeds', function () {
      const lock = path.join(dir, 'collector.lock');
      const release = acquireFileLockSync(lock);
      expect(fs.existsSync(lock)).to.equal(true);
      const held = JSON.parse(fs.readFileSync(lock, 'utf8'));
      expect(held.pid).to.equal(process.pid);
      expect(held.token).to.be.a('string');
      release();
      expect(fs.existsSync(lock)).to.equal(false);
      const release2 = acquireFileLockSync(lock);
      release2();
    });

    it('fails closed with ELOCKED while another invocation holds the lock', function () {
      const lock = path.join(dir, 'collector.lock');
      const release = acquireFileLockSync(lock);
      try {
        expect(() => acquireFileLockSync(lock)).to.throw(/another run holds the lock/);
        try {
          acquireFileLockSync(lock);
        } catch (e) {
          expect(e.code).to.equal('ELOCKED');
          // WP-01S-F2 B1: the diagnostic names the owner and the operator
          // recovery procedure; the owner block is exposed on the error.
          expect(e.owner).to.be.an('object');
          expect(e.owner.pid).to.equal(process.pid);
          expect(e.message).to.include('Recovery (operator-assisted');
          expect(e.message).to.include('NOT proof of ownership');
        }
      } finally {
        release();
      }
    });

    it('NEVER takes over a stale lock (fail-closed, WP-01S-F2 B1: elapsed time is not proof of death)', function () {
      const lock = path.join(dir, 'collector.lock');
      // A lock left by a "crashed" run hours ago — the old model took it
      // over after 2h; the WP-01S-F2 model NEVER unlinks it from the
      // acquirer side (a long-running collector exceeds any fixed
      // window, and the stat/unlink/recreate sequence raced).
      const staleAgeMs = 3 * 60 * 60 * 1000; // 3h
      const old = new Date(Date.now() - staleAgeMs);
      fs.writeFileSync(lock, JSON.stringify({ token: 'dead-run', pid: 999999 }) + '\n');
      fs.utimesSync(lock, old, old);
      try {
        acquireFileLockSync(lock);
        throw new Error('acquisition of a stale lock must fail closed');
      } catch (e) {
        expect(e.code).to.equal('ELOCKED');
        // The original lock content is untouched — the acquirer did not
        // delete or overwrite another process's (possibly active) lock.
        const current = JSON.parse(fs.readFileSync(lock, 'utf8'));
        expect(current.token).to.equal('dead-run');
        expect(current.pid).to.equal(999999);
        expect(e.message).to.include('rm ' + lock);
      }
    });

    it('rejects the staleMs option (ownership never expires by elapsed time)', function () {
      const lock = path.join(dir, 'collector.lock');
      expect(() => acquireFileLockSync(lock, { staleMs: 60000 })).to.throw(TypeError);
      expect(() => acquireFileLockSync(lock, { staleMs: 60000 })).to.throw(/staleMs is no longer supported/);
      expect(fs.existsSync(lock)).to.equal(false);
    });

    it('release() never unlinks a lock owned by another invocation (B3 ownership)', function () {
      const lock = path.join(dir, 'collector.lock');
      const release = acquireFileLockSync(lock);
      // Simulate the lock being taken over / replaced by another run
      // between our acquire and our release.
      fs.writeFileSync(lock, JSON.stringify({ token: 'another-run-token', pid: 424242 }) + '\n');
      release();
      const current = JSON.parse(fs.readFileSync(lock, 'utf8'));
      expect(current.token).to.equal('another-run-token');
      expect(fs.existsSync(lock)).to.equal(true);
      fs.unlinkSync(lock);
    });

    it('refuses to break a fresh foreign lock (no stale takeover race)', function () {
      const lock = path.join(dir, 'collector.lock');
      fs.writeFileSync(lock, JSON.stringify({ token: 'live-foreign', pid: 424242 }) + '\n');
      expect(() => acquireFileLockSync(lock)).to.throw(/another run holds the lock/);
      expect(fs.readFileSync(lock, 'utf8')).to.include('live-foreign');
      fs.unlinkSync(lock);
    });
  });

  describe('acquireFileLockSync multiprocess behavior (WP-01S-F2 B1 — real child processes)', function () {
    let dir;
    let racerPath;

    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-mp-test-'));
      racerPath = path.join(dir, 'lock-racer.js');
      fs.writeFileSync(racerPath, [
        "'use strict';",
        "const { acquireFileLockSync } = require(process.env.LOCK_LIB_PATH);",
        "const lockPath = process.argv[2];",
        "const holdMs = Number(process.env.RACER_HOLD_MS || '0');",
        "try {",
        "  const release = acquireFileLockSync(lockPath);",
        "  const content = JSON.parse(require('node:fs').readFileSync(lockPath, 'utf8'));",
        "  process.stdout.write('ACQUIRED ' + content.token + '\\n');",
        "  if (holdMs > 0) { setTimeout(() => { release(); process.stdout.write('RELEASED\\n'); }, holdMs); }",
        "  else { release(); process.stdout.write('RELEASED\\n'); }",
        "} catch (e) {",
        "  if (e && e.code === 'ELOCKED') { process.stdout.write('ELOCKED\\n'); process.exit(0); }",
        "  process.stderr.write(String(e && e.stack || e) + '\\n');",
        "  process.exit(2);",
        "}",
      ].join('\n'));
    });

    afterEach(function () {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    function spawnRacer(lockPath, holdMs) {
      const { spawn } = require('node:child_process');
      return spawn(process.execPath, [racerPath, lockPath], {
        env: Object.assign({}, process.env, {
          LOCK_LIB_PATH: path.join(ROOT, 'scripts', 'oneoff', 'lib', 'atomic-fs.js'),
          RACER_HOLD_MS: String(holdMs || 0),
        }),
      });
    }

    it('concurrent acquisition: exactly one of N racing processes wins; losers fail closed without touching the lock', function () {
      this.timeout(30000);
      const lockPath = path.join(dir, 'collector.lock');
      const N = 6;
      const children = [];
      for (let i = 0; i < N; i++) children.push(spawnRacer(lockPath, 3000));
      const results = children.map((child) => new Promise((resolve) => {
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
      }));
      return Promise.all(results).then((rs) => {
        const acquired = rs.filter((r) => r.out.includes('ACQUIRED'));
        const elocked = rs.filter((r) => r.out.includes('ELOCKED'));
        // O_EXCL is atomic: exactly one winner, no interleaved takeover.
        expect(acquired.length).to.equal(1);
        expect(elocked.length).to.equal(N - 1);
        for (const r of rs) expect(r.code).to.equal(0);
        // Winner's token is on disk while held; after release the lock is
        // gone and no racer's failure deleted or replaced another's lock.
        const winnerToken = acquired[0].out.split('ACQUIRED ')[1].split('\n')[0];
        expect(rs.filter((r) => r.out.includes('ELOCKED')).every((r) => !r.out.includes(winnerToken))).to.equal(true);
      });
    });

    it('a live owner holding the lock for a long time is never expired or broken (long-running collectors)', function () {
      this.timeout(20000);
      const lockPath = path.join(dir, 'collector.lock');
      const holder = spawnRacer(lockPath, 1500); // simulates a long-running collector
      // Wait until the holder owns the lock, then race it from the parent.
      return new Promise((resolve) => {
        let out = '';
        holder.stdout.on('data', (d) => { out += d; if (out.includes('ACQUIRED')) resolve(); });
      }).then(() => new Promise((resolve) => {
        const contender = spawnRacer(lockPath, 0);
        let cOut = '';
        contender.stdout.on('data', (d) => { cOut += d; });
        contender.on('close', () => resolve(cOut));
      })).then((cOut) => {
        expect(cOut).to.include('ELOCKED');
        // The holder is still alive and still owns the lock — the failed
        // contender must NOT have removed it.
        expect(fs.existsSync(lockPath)).to.equal(true);
        return new Promise((resolve) => {
          let hOut = '';
          holder.stdout.on('data', (d) => { hOut += d; });
          holder.on('close', () => resolve(hOut));
        });
      }).then((hOut) => {
        expect(hOut).to.include('RELEASED');
        expect(fs.existsSync(lockPath)).to.equal(false);
      });
    });

    it('crashed owner: the lock survives with its owner diagnostics, and operator-assisted recovery unblocks', function () {
      this.timeout(20000);
      const lockPath = path.join(dir, 'collector.lock');
      const { spawn } = require('node:child_process');
      // Child acquires the lock, then is SIGKILLed without releasing —
      // the exact on-disk state a collector crash leaves behind.
      const crashed = spawn(process.execPath, [racerPath, lockPath], {
        env: Object.assign({}, process.env, {
          LOCK_LIB_PATH: path.join(ROOT, 'scripts', 'oneoff', 'lib', 'atomic-fs.js'),
          RACER_HOLD_MS: '60000',
        }),
      });
      return new Promise((resolve) => {
        let out = '';
        crashed.stdout.on('data', (d) => { out += d; if (out.includes('ACQUIRED')) resolve(); });
      }).then(() => {
        const crashedPid = crashed.pid;
        crashed.kill('SIGKILL');
        return new Promise((resolve) => crashed.on('close', () => resolve(crashedPid)));
      }).then((crashedPid) => {
        // Fail closed: the stale lock is NEVER taken over automatically.
        try {
          acquireFileLockSync(lockPath);
          throw new Error('must not acquire a crashed run lock');
        } catch (e) {
          expect(e.code).to.equal('ELOCKED');
          expect(e.owner.pid).to.equal(crashedPid);
          expect(e.owner.host).to.be.a('string');
          expect(e.owner.acquiredAt).to.be.a('string');
        }
        // Lock still on disk, still owned by the crashed run.
        const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        expect(current.pid).to.equal(crashedPid);
        // Operator-assisted recovery: verify the owner is gone (it is —
        // SIGKILLed), then remove the lockfile by hand and rerun.
        fs.unlinkSync(lockPath);
        const release = acquireFileLockSync(lockPath);
        expect(fs.existsSync(lockPath)).to.equal(true);
        release();
        expect(fs.existsSync(lockPath)).to.equal(false);
      });
    });
  });

  describe('source-level remediation pins', function () {
    it('windowed-net-check.js no longer writes a fixed /tmp path and uses a private temp dir', function () {
      const src = readSrc('scripts/oneoff/windowed-net-check.js');
      expect(src).to.not.match(/writeFileSync\(["'`]\/tmp\//);
      expect(src).to.not.include('"/tmp/windowed-net-check.json"');
      expect(src).to.include('mkdtempSync');
      expect(src).to.include("require(\"node:os\")");
    });

    it('full-windowed-net-check.js no longer writes a fixed /tmp path and uses a private temp dir', function () {
      const src = readSrc('scripts/oneoff/full-windowed-net-check.js');
      expect(src).to.not.match(/writeFileSync\(["'`]\/tmp\//);
      expect(src).to.not.include('"/tmp/full-windowed-check.json"');
      expect(src).to.include('mkdtempSync');
      expect(src).to.include("require(\"node:os\")");
    });

    it('prospective-collect.js freeze record is crash-consistent exclusive-create (never clobbers, never torn)', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include('atomicCreateExclusiveSync(FREEZE_PATH');
      expect(src).to.include('EEXIST');
      // The old O_EXCL writeFileSync (torn-on-crash) must be gone.
      expect(src).to.not.match(/fs\.writeFileSync(FREEZE_PATH|hashPath)/);
      // WP-01S-F2 C1/RI-01: the existing record is PARSED AND VALIDATED
      // (hash-bound to current frozen inputs) before any collection;
      // inconsistent records quarantine the run instead of being trusted.
      expect(src).to.include('parseFreezeRecord');
      expect(src).to.include('validateFreezeRecord');
      expect(src).to.include('invalid-research-state');
    });

    it('prospective-collect.js state writes are atomic and reads are existence-free', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include('atomicWriteFileSync(STATE_PATH');
      expect(src).to.include('readTextFileOrNull(STATE_PATH)');
      // Evidence is read byte-exactly through the strict-UTF-8 buffer path
      // (WP-01S-F2 acceptance correction R2: zero-byte acceptance, strict
      // decode, byte-for-byte quarantine).
      expect(src).to.include('readBufferOrNull(BUYS_PATH)');
      expect(src).to.include('readBufferOrNull(f)');
      // The old check-then-use pairs must be gone.
      expect(src).to.not.include('fs.existsSync(statePath)');
      expect(src).to.not.include('fs.existsSync(buysPath)');
      expect(src).to.not.include('fs.existsSync(hashPath)');
      expect(src).to.not.include('fs.writeFileSync(statePath');
      expect(src).to.not.match(/fs\.writeFileSync\(FREEZE_PATH/);
    });

    it('prospective-collect.js appends are symlink-safe and partial-write-safe (B4)', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include('openAppendOnlySync(BUYS_PATH)');
      expect(src).to.include('writeAllSync(outFh');
      // The old symlink-following append handle must be gone.
      expect(src).to.not.include('fs.openSync(buysPath, "a")');
      expect(src).to.not.include('fs.writeSync(outFh');
    });

    it('prospective-collect.js serializes concurrent runs with the fail-closed run lock (B1)', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include("acquireFileLockSync(LOCK_PATH)");
      expect(src).to.include('releaseLock()');
      expect(src).to.include("LOCK_PATH = PROSPECTIVE_DIR + \"/collector.lock\"");
    });

    it('prospective-collect.js pins the WP-01S-F2 persistence protocol (journal, strict evidence, outcome contract)', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      // C2/RI-02 write-ahead journal + deterministic reconciliation.
      expect(src).to.include('weaver-collect-journal/v1');
      expect(src).to.include('reconcileInterruptedRun');
      expect(src).to.include("status: \"open\"");
      // C3/RI-03 outcome → exit-code contract (partial coverage must not
      // exit 0).
      expect(src).to.include('OUTCOME_EXIT_CODES');
      expect(src).to.include('"partial-provider-failure": 4');
      expect(src).to.include('"invalid-research-state": 2');
      expect(src).to.include('"lock-contention": 3');
      expect(src).to.include('"quarantined-evidence": 5');
      expect(src).to.include('OUTCOME: "');
      // C4/RI-04 strict evidence load + quarantine (no silent skipping).
      expect(src).to.include('loadObservationsStrict');
      expect(src).to.include('quarantineArtifact');
      // The silent skip of malformed JSONL lines must be gone.
      expect(src).to.not.include('/* skip malformed line */');
      // B4/F06 output-directory trust validation.
      expect(src).to.include('validateRealDirectorySync(PROSPECTIVE_DIR)');
    });

    it('pull-treatment-trade-history.js validates canonical address shape and writes atomically (acceptance correction A)', function () {
      const src = readSrc('scripts/oneoff/pull-treatment-trade-history.js');
      // The broken S2-F guard (40 bare hex, rejects the committed
      // 0x-prefixed dataset) must be gone…
      expect(src).to.not.include('/^[0-9a-f]{40}$/.test(addr)');
      expect(src).to.not.include('buyers[i].address.toLowerCase()');
      // …replaced by the canonical validator used at the same site.
      expect(src).to.include('resolveTradeHistoryPath(TRADE_HISTORY_DIR, buyers[i].address)');
      expect(src).to.include('require("./lib/eth-address.js")');
      expect(src).to.include('atomicWriteFileSync(outPath');
      // Cache reads are byte-exact buffer reads (strict UTF-8 + original-
      // bytes quarantine, acceptance correction R2/R5).
      expect(src).to.include('readBufferOrNull(outPath)');
      expect(src).to.not.include('fs.existsSync(outPath)');
      expect(src).to.not.include('fs.writeFileSync(outPath');
    });

    it('pull-treatment-trade-history.js pins the WP-01S-F2 B2 cache transaction', function () {
      const src = readSrc('scripts/oneoff/pull-treatment-trade-history.js');
      // Per-wallet transaction lock around the whole read-fetch-validate-
      // write transaction (serialized conflicting updates).
      expect(src).to.include('acquireFileLockSync(txLockPath)');
      expect(src).to.include('releaseTxLock()');
      // Cached records validated before reuse; complete evidence never
      // replaced by an incomplete fetch. (WP-01S-F2 acceptance correction
      // R5: rows are validated as transaction rows and the strict page
      // classifier replaces the old validateProviderRows helper.)
      expect(src).to.include('loadValidatedCache');
      expect(src).to.include('validateTransactionRow');
      expect(src).to.include('classifyProviderPage');
      expect(src).to.include('preserving COMPLETE cached history over INCOMPLETE refetch');
      // Invalid cache quarantined, original bytes preserved.
      expect(src).to.include('quarantineCache');
      // B4/F06 output-directory trust validation.
      expect(src).to.include('validateRealDirectorySync(TRADE_HISTORY_DIR)');
    });

    it('atomic-fs.js pins the WP-01S-F2 fail-closed and durability guarantees', function () {
      const src = readSrc('scripts/oneoff/lib/atomic-fs.js');
      // B1/F01: no elapsed-time takeover anywhere.
      expect(src).to.not.include('staleMs =');
      expect(src).to.not.include('mtimeMs');
      expect(src).to.not.match(/unlinkSync\(lockPath\)[\s\S]{0,200}tryCreate/);
      // B3/F05: payload fsync before rename/link + parent-directory fsync.
      expect(src).to.include('fsyncDirSync');
      expect((src.match(/fsyncSync\(fh\)/g) || []).length).to.be.at.least(2);
      // B4/F06: no silent O_NOFOLLOW degradation.
      expect(src).to.include('EUNSUPPORTED');
      expect(src).to.not.include('the flag resolves to 0 and plain append semantics are kept');
    });

    it('all patched scripts parse as valid JavaScript', function () {
      for (const rel of [
        'scripts/oneoff/lib/atomic-fs.js',
        'scripts/oneoff/lib/eth-address.js',
        'scripts/oneoff/prospective-collect.js',
        'scripts/oneoff/pull-treatment-trade-history.js',
        'scripts/oneoff/windowed-net-check.js',
        'scripts/oneoff/full-windowed-net-check.js',
      ]) {
        // The one-off scripts self-execute on require, so they are checked
        // with vm.Script (syntax only) instead of require().
        const vm = require('node:vm');
        const { Script } = vm;
        expect(() => new Script(readSrc(rel), { filename: rel }), rel).to.not.throw();
      }
    });
  });
});

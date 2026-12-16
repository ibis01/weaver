'use strict';

/**
 * WP-01S-F S2-F regression tests — CodeQL extended-suite high-severity
 * findings in one-off research scripts.
 *
 * The one-off scripts self-execute (main() runs on require) and hit the
 * network, so they cannot be required in tests. Two layers are asserted:
 *
 *   1. Behavioral tests of the shared hardened-fs helper
 *      (scripts/oneoff/lib/atomic-fs.js) that removed the CWE-367
 *      check-then-use patterns — real filesystem behavior in tmpdirs.
 *   2. Source-level assertions pinning each remediation in the four
 *      patched scripts (no fixed /tmp paths, exclusive-create freeze
 *      record, atomic state/cache writes, existence-free reads, and
 *      address-shape validation before path construction).
 */

const { expect } = require('chai');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const { atomicWriteFileSync, readTextFileOrNull } = require('../../scripts/oneoff/lib/atomic-fs.js');

function readSrc(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

describe('oneoff script hardening (S2-F)', function () {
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

    it('cleans up the temp file when the write fails', function () {
      // Force a failure: make the directory read-only after target creation.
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

    it('prospective-collect.js freeze record is exclusive-create (never clobbers)', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include('flag: "wx"');
      expect(src).to.include('EEXIST');
    });

    it('prospective-collect.js state writes are atomic and reads are existence-free', function () {
      const src = readSrc('scripts/oneoff/prospective-collect.js');
      expect(src).to.include('atomicWriteFileSync(statePath');
      expect(src).to.include('readTextFileOrNull(statePath)');
      expect(src).to.include('readTextFileOrNull(buysPath)');
      expect(src).to.include('readBufferOrNull(f)');
      // The old check-then-use pairs must be gone — including the freeze
      // record's early-return existsSync (the exclusive-create write is the
      // existence check now).
      expect(src).to.not.include('fs.existsSync(statePath)');
      expect(src).to.not.include('fs.existsSync(buysPath)');
      expect(src).to.not.include('fs.existsSync(hashPath)');
      expect(src).to.not.include('fs.writeFileSync(statePath');
      expect(src).to.not.include('fs.writeFileSync(hashPath, lines.join("\\n") + "\\n")');
    });

    it('pull-treatment-trade-history.js validates address shape and writes atomically', function () {
      const src = readSrc('scripts/oneoff/pull-treatment-trade-history.js');
      expect(src).to.include('/^[0-9a-f]{40}$/.test(addr)');
      expect(src).to.include('atomicWriteFileSync(outPath');
      expect(src).to.include('readTextFileOrNull(outPath)');
      expect(src).to.not.include('fs.existsSync(outPath)');
      expect(src).to.not.include('fs.writeFileSync(outPath');
    });

    it('all patched scripts parse as valid JavaScript', function () {
      for (const rel of [
        'scripts/oneoff/lib/atomic-fs.js',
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

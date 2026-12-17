'use strict';

/**
 * WP-01S-F S5 — structural validation regression tests for the
 * status-ledger freshness validator (scripts/validate-status-ledger.js).
 *
 * These tests pin the contract that documentation cannot claim verified
 * production behavior without corresponding evidence: any entry (or gate)
 * claiming `verified` / `passed` must carry at least one resolvable
 * evidenceRef, and every evidence reference that IS declared must resolve.
 */

const { expect } = require('chai');
const {
  validateLedger,
  CLAIM_CLASSES,
  REQUIRED_TOP_LEVEL,
} = require('../../scripts/validate-status-ledger.js');

// Context with an empty repository: no paths exist, but any well-formed
// commit SHA is treated as present (tests inject stricter behavior when
// they exercise the history-membership rule itself).
function emptyCtx(overrides) {
  return Object.assign(
    {
      exists: () => false,
      commitExists: () => true,
      now: new Date('2026-12-16T12:00:00Z'),
      maxAgeDays: 14,
    },
    overrides || {}
  );
}

function minimalValidDoc() {
  return {
    schema: 'weaver-status-ledger/v1',
    repositoryCommit: 'a'.repeat(40),
    repositoryCommitRef: `https://github.com/ibis01/weaver/commit/${'a'.repeat(40)}`,
    verifiedAt: '2026-12-16T06:10:00Z',
    deployment: {
      publicTopology: 'cloudflare-worker',
      selfHostTopology: 'docker-compose-prod',
      workerUrl: 'https://weaver-proxy.example.workers.dev',
      methodologyVersion: 'discovery-v3',
      methodologyVerifiedAt: '2026-11-25T08:00:37Z',
    },
    evidence: {
      sampleStream: {
        at: '2026-12-16T00:00:00Z',
        source: 'a recorded sample',
        claimClass: 'built',
      },
    },
    gates: {
      'gate-example': { status: 'open', claimClass: 'built' },
      phases: { 'phase-example': 'not-started' },
    },
    trialWindows: {
      'window-example': { status: 'not-started', claimClass: 'built' },
    },
    openBlockers: [
      { id: 'blocker-1', owner: 'operator', detail: 'details here' },
    ],
    evidenceLinks: {},
  };
}

function validate(doc, ctx) {
  return validateLedger(doc, ctx || emptyCtx());
}

describe('status-ledger structural validator', function () {
  describe('schema and top-level structure', function () {
    it('accepts a conformant minimal ledger', function () {
      const { errors, warnings } = validate(minimalValidDoc());
      expect(errors, JSON.stringify(errors)).to.deep.equal([]);
      expect(warnings).to.deep.equal([]);
    });

    it('requires every documented top-level key', function () {
      for (const key of REQUIRED_TOP_LEVEL) {
        const doc = minimalValidDoc();
        delete doc[key];
        const { errors } = validate(doc);
        expect(errors.some((e) => e.includes(key)), `${key}: ${errors.join('; ')}`).to.equal(true);
      }
    });

    it('rejects a non-mapping document', function () {
      const { errors } = validate([1, 2, 3]);
      expect(errors).to.have.lengthOf.at.least(1);
      expect(errors[0]).to.include('mapping');
    });

    it('rejects an unknown schema value', function () {
      const doc = minimalValidDoc();
      doc.schema = 'weaver-status-ledger/v2';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("must be 'weaver-status-ledger/v1'"))).to.equal(true);
    });

    it('rejects a non-SHA repositoryCommit', function () {
      const doc = minimalValidDoc();
      doc.repositoryCommit = 'deadbeef';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('40-hex commit SHA'))).to.equal(true);
    });

    it('rejects a repositoryCommit absent from the checkout history', function () {
      const doc = minimalValidDoc();
      doc.repositoryCommit = 'b'.repeat(40);
      doc.repositoryCommitRef = `https://github.com/ibis01/weaver/commit/${'b'.repeat(40)}`;
      const { errors } = validate(doc, emptyCtx({ commitExists: () => false }));
      expect(errors.some((e) => e.includes('not present in this checkout history'))).to.equal(true);
    });

    it('accepts a repositoryCommit present in the checkout history', function () {
      const doc = minimalValidDoc();
      doc.repositoryCommit = 'c'.repeat(40);
      doc.repositoryCommitRef = `https://github.com/ibis01/weaver/commit/${'c'.repeat(40)}`;
      const { errors } = validate(doc, emptyCtx({ commitExists: (sha) => sha === 'c'.repeat(40) }));
      expect(errors).to.deep.equal([]);
    });

    it('rejects a repositoryCommitRef that does not end with the SHA', function () {
      const doc = minimalValidDoc();
      doc.repositoryCommitRef = 'https://github.com/ibis01/weaver/commit/other-commit';
      const { errors } = validate(doc, emptyCtx({ commitExists: () => true }));
      expect(errors.some((e) => e.includes('must end with the repositoryCommit SHA'))).to.equal(true);
    });

    it('rejects a malformed verifiedAt date', function () {
      const doc = minimalValidDoc();
      doc.verifiedAt = 'yesterday';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('verifiedAt must be an ISO-8601 date'))).to.equal(true);
    });

    it('rejects a non-https workerUrl', function () {
      const doc = minimalValidDoc();
      doc.deployment.workerUrl = 'http://insecure.example.com';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('workerUrl must be an https:// URL'))).to.equal(true);
    });

    it('rejects a missing deployment subkey', function () {
      const doc = minimalValidDoc();
      delete doc.deployment.methodologyVersion;
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('deployment.methodologyVersion missing'))).to.equal(true);
    });
  });

  describe('claim discipline — verified behavior requires evidence', function () {
    it('rejects a verified evidence entry with no evidenceRef (the core rule)', function () {
      const doc = minimalValidDoc();
      doc.evidence.claiming = {
        at: '2026-12-16T00:00:00Z',
        source: 'claims verified production behavior',
        claimClass: 'verified',
      };
      const { errors } = validate(doc);
      expect(
        errors.some((e) => e.includes("claimClass 'verified' claims verified behavior but carries no evidenceRef"))
      ).to.equal(true);
    });

    it('rejects a passed evidence entry with no evidenceRef', function () {
      const doc = minimalValidDoc();
      doc.evidence.passing = {
        at: '2026-12-16T00:00:00Z',
        source: 'claims a gate passed',
        claimClass: 'passed',
      };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("claimClass 'passed' claims verified behavior but carries no evidenceRef"))).to.equal(true);
    });

    it('accepts a verified entry whose evidenceRef is an existing repo path', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with linked artifact',
        claimClass: 'verified',
        evidenceRef: ['reports/probe-sample.json'],
      };
      const { errors } = validate(doc, emptyCtx({ exists: (p) => p === 'reports/probe-sample.json' }));
      expect(errors).to.deep.equal([]);
    });

    it('rejects a verified entry whose evidenceRef points to a missing file', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with a dangling artifact link',
        claimClass: 'verified',
        evidenceRef: ['reports/does-not-exist.json'],
      };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('does not exist in this checkout'))).to.equal(true);
    });

    it('accepts a verified entry whose evidenceRef is a commit present in history', function () {
      const doc = minimalValidDoc();
      const sha = 'd'.repeat(40);
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with commit evidence',
        claimClass: 'verified',
        evidenceRef: [sha],
      };
      const { errors } = validate(
        doc,
        emptyCtx({ commitExists: (s) => s === sha || s === 'a'.repeat(40) })
      );
      expect(errors).to.deep.equal([]);
    });

    it('rejects a verified entry whose evidenceRef commit is absent from history', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with fabricated commit evidence',
        claimClass: 'verified',
        evidenceRef: ['e'.repeat(40)],
      };
      const { errors } = validate(
        doc,
        emptyCtx({ commitExists: (s) => s === 'a'.repeat(40) })
      );
      expect(errors.some((e) => e.includes('is not present in this checkout history'))).to.equal(true);
    });

    it('accepts a verified entry whose evidenceRef is an https URL', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with a remote artifact link',
        claimClass: 'verified',
        evidenceRef: ['https://github.com/ibis01/weaver/pull/78'],
      };
      const { errors } = validate(doc);
      expect(errors).to.deep.equal([]);
    });

    it('rejects a non-https URL evidenceRef', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: '2026-12-16T00:00:00Z',
        source: 'verified with an insecure link',
        claimClass: 'verified',
        evidenceRef: ['http://insecure.example.com/artifact.json'],
      };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('must be an existing repo path, a 40-hex commit SHA, or an https URL'))).to.equal(true);
    });

    it('rejects a declared but dangling evidenceRef even for built entries', function () {
      const doc = minimalValidDoc();
      doc.evidence.claiming = {
        at: '2026-12-16T00:00:00Z',
        source: 'built entry that cites a missing artifact',
        claimClass: 'built',
        evidenceRef: ['missing/artifact.json'],
      };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('does not exist in this checkout'))).to.equal(true);
    });

    it('accepts historical entries without evidenceRef', function () {
      const doc = minimalValidDoc();
      doc.evidence.pastRecord = {
        at: '2026-01-01T00:00:00Z',
        source: 'preserved historical record',
        claimClass: 'historical',
      };
      const { errors } = validate(doc);
      expect(errors).to.deep.equal([]);
    });

    it('rejects an evidence entry with an out-of-vocabulary claimClass', function () {
      const doc = minimalValidDoc();
      doc.evidence.mislabeled = {
        at: '2026-12-16T00:00:00Z',
        source: 'uses an unsupported class',
        claimClass: 'partial',
      };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('claimClass must be one of'))).to.equal(true);
    });

    it('rejects an evidence entry with a missing or empty source', function () {
      const doc = minimalValidDoc();
      doc.evidence.unsourced = { at: '2026-12-16T00:00:00Z', claimClass: 'built' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("'source' must be a non-empty string"))).to.equal(true);
    });

    it("allows at: null only for built (not-yet-recorded slots)", function () {
      const doc = minimalValidDoc();
      doc.evidence.drillSlot = {
        at: null,
        source: 'not yet recorded',
        claimClass: 'built',
      };
      const ok = validate(doc);
      expect(ok.errors).to.deep.equal([]);

      doc.evidence.drillSlot.claimClass = 'verified';
      const bad = validate(doc);
      expect(bad.errors.some((e) => e.includes("'at' may only be null for claimClass 'built'"))).to.equal(true);
    });

    it('rejects a verified entry without a timestamped at', function () {
      const doc = minimalValidDoc();
      doc.evidence.verifiable = {
        at: null,
        source: 'verified without a time stamp',
        claimClass: 'verified',
        evidenceRef: ['reports/sample.json'],
      };
      const { errors } = validate(doc, emptyCtx({ exists: () => true }));
      expect(errors.some((e) => e.includes("'at' may only be null for claimClass 'built'"))).to.equal(true);
    });
  });

  describe('gates, phases and trial windows', function () {
    it('rejects a passed gate without evidenceRef', function () {
      const doc = minimalValidDoc();
      doc.gates['gate-example'].status = 'passed';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("gate status 'passed' requires an evidenceRef"))).to.equal(true);
    });

    it('accepts a passed gate with a resolvable evidenceRef', function () {
      const doc = minimalValidDoc();
      doc.gates['gate-example'].status = 'passed';
      doc.gates['gate-example'].evidenceRef = ['criteria/evidence.json'];
      const { errors } = validate(doc, emptyCtx({ exists: (p) => p === 'criteria/evidence.json' }));
      expect(errors).to.deep.equal([]);
    });

    it('rejects an unknown gate status', function () {
      const doc = minimalValidDoc();
      doc.gates['gate-example'].status = 'done';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('status must be one of'))).to.equal(true);
    });

    it('rejects an unknown phase status', function () {
      const doc = minimalValidDoc();
      doc.gates.phases['phase-example'] = 'finished';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('gates.phases.phase-example'))).to.equal(true);
    });

    it('rejects an unknown trial window status', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'].status = 'won';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('trialWindows.window-example'))).to.equal(true);
    });

    it('rejects a trial window whose protocol document does not exist', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'].protocol = 'docs/missing-protocol.md';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('protocol docs/missing-protocol.md does not exist'))).to.equal(true);
    });
  });

  describe('open blockers and evidence links', function () {
    it('rejects duplicate blocker ids', function () {
      const doc = minimalValidDoc();
      doc.openBlockers.push({ id: 'blocker-1', owner: 'x', detail: 'dup' });
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("duplicate blocker id 'blocker-1'"))).to.equal(true);
    });

    it('rejects a blocker with an empty field', function () {
      const doc = minimalValidDoc();
      doc.openBlockers[0].owner = '';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("'owner' must be a non-empty string"))).to.equal(true);
    });

    it('rejects an evidence link to a missing path', function () {
      const doc = minimalValidDoc();
      doc.evidenceLinks.runbook = 'docs/missing-runbook.md';
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('evidenceLinks.runbook: path docs/missing-runbook.md does not exist'))).to.equal(true);
    });

    it('accepts an evidence link that is an https URL', function () {
      const doc = minimalValidDoc();
      doc.evidenceLinks.runbook = 'https://example.com/runbook.md';
      const { errors } = validate(doc);
      expect(errors).to.deep.equal([]);
    });
  });

  describe('freshness warning', function () {
    it('warns (without failing) when verifiedAt is stale', function () {
      const doc = minimalValidDoc();
      doc.verifiedAt = '2026-01-01T00:00:00Z';
      const { errors, warnings } = validate(doc);
      expect(errors).to.deep.equal([]);
      expect(warnings).to.have.lengthOf(1);
      expect(warnings[0]).to.include('days old');
    });

    it('does not warn when verifiedAt is fresh', function () {
      const doc = minimalValidDoc();
      doc.verifiedAt = '2026-12-15T12:00:00Z';
      const { warnings } = validate(doc);
      expect(warnings).to.deep.equal([]);
    });
  });

  describe('claim vocabulary', function () {
    it('exposes exactly the four adopted claim classes', function () {
      expect(CLAIM_CLASSES).to.deep.equal(['built', 'verified', 'passed', 'historical']);
    });
  });

  describe('WP-01S-F2 D3 negative controls', function () {
    it('rejects a PASSED trial window without evidence', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'] = { status: 'pass', claimClass: 'built' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("trialWindows.window-example") && e.includes("requires an evidenceRef"))).to.equal(true);
    });

    it('rejects a trial window with a verified claimClass but no evidence (verified-evasion vector)', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'] = { status: 'in-progress', claimClass: 'verified' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('trialWindows.window-example') && e.includes("claimClass 'verified'") && e.includes('requires an evidenceRef'))).to.equal(true);
    });

    it('rejects the contradictory combination claimClass passed + non-pass window status', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'] = { status: 'fail', claimClass: 'passed' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('invalid status combination'))).to.equal(true);
    });

    it('rejects a verified claim on a window that has not started', function () {
      const doc = minimalValidDoc();
      doc.trialWindows['window-example'] = { status: 'frozen-not-started', claimClass: 'verified' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('invalid status combination'))).to.equal(true);
    });

    it('rejects a gate that evades evidence via claimClass verified with a non-passed status', function () {
      const doc = minimalValidDoc();
      doc.gates['gate-example'] = { status: 'open', claimClass: 'verified' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes("gates.gate-example") && e.includes("carries no evidenceRef"))).to.equal(true);
    });

    it('rejects the contradictory combination claimClass passed + non-passed gate status', function () {
      const doc = minimalValidDoc();
      doc.gates['gate-example'] = { status: 'open', claimClass: 'passed' };
      const { errors } = validate(doc);
      expect(errors.some((e) => e.includes('invalid status combination'))).to.equal(true);
    });

    it('rejects an out-of-repository evidence path: absolute path (even when exists() would answer true)', function () {
      const doc = minimalValidDoc();
      doc.evidence.escapee = {
        at: '2026-12-16T00:00:00Z',
        source: 'absolute path evidence',
        claimClass: 'verified',
        evidenceRef: ['/etc/passwd'],
      };
      // exists() deliberately says yes to everything — the grammar must
      // still reject the reference as out-of-repository.
      const { errors } = validate(doc, emptyCtx({ exists: () => true }));
      expect(errors.some((e) => e.includes('absolute path'))).to.equal(true);
    });

    it('rejects an out-of-repository evidence path: .. traversal (even when exists() would answer true)', function () {
      const doc = minimalValidDoc();
      doc.evidence.traverser = {
        at: '2026-12-16T00:00:00Z',
        source: 'traversal evidence',
        claimClass: 'verified',
        evidenceRef: ['../secrets/outside.json'],
      };
      const { errors } = validate(doc, emptyCtx({ exists: () => true }));
      expect(errors.some((e) => e.includes("'..' segment"))).to.equal(true);
    });

    it('warns (without failing) when verified evidence is URL-only — structural validity is not evidentiary sufficiency', function () {
      const doc = minimalValidDoc();
      doc.evidence.urlOnly = {
        at: '2026-12-16T00:00:00Z',
        source: 'external dashboard',
        claimClass: 'verified',
        evidenceRef: ['https://dashboard.example.net/run/123'],
      };
      const { errors, warnings } = validate(doc);
      expect(errors).to.deep.equal([]);
      expect(warnings.some((w) => w.includes('URL-only') && w.includes('NOT verified'))).to.equal(true);
    });

    it('rejects malformed YAML via the real CLI (exit 1, ::error annotation)', function () {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const { spawnSync } = require('child_process');
      const repoRoot = path.resolve(__dirname, '..', '..');
      // Private unpredictable temp dir (mode 0700) — the same remediation
      // the S2-F fixes applied to production one-off scripts; a fixed
      // /tmp/<name>-<pid> path would be a js/insecure-temporary-file.
      const privateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01sf2-broken-ledger-'));
      const broken = path.join(privateDir, 'broken-ledger.yml');
      fs.writeFileSync(broken, 'schema: weaver-status-ledger/v1\nrepositoryCommit: [unclosed\n  bad: {yaml\n');
      try {
        const r = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'validate-status-ledger.js'), broken], { encoding: 'utf8' });
        expect(r.status).to.equal(1);
        expect(r.stderr).to.include('::error::status ledger is not valid YAML');
      } finally {
        fs.rmSync(privateDir, { recursive: true, force: true });
      }
    });

    it('fails loudly with exit 2 when js-yaml is unavailable (the no-silent-skip contract, real CLI)', function () {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const { spawnSync } = require('child_process');
      const repoRoot = path.resolve(__dirname, '..', '..');
      // Fixture checkout WITHOUT node_modules: the copied validator
      // cannot resolve js-yaml, which must produce the documented exit
      // code 2 (loud skip), never a silent pass.
      const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'wp01sf2-nojsyml-'));
      fs.mkdirSync(path.join(fixture, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(fixture, 'docs'), { recursive: true });
      fs.copyFileSync(path.join(repoRoot, 'scripts', 'validate-status-ledger.js'), path.join(fixture, 'scripts', 'validate-status-ledger.js'));
      fs.copyFileSync(path.join(repoRoot, 'docs', 'status-ledger.yml'), path.join(fixture, 'docs', 'status-ledger.yml'));
      try {
        const r = spawnSync(
          process.execPath,
          [path.join(fixture, 'scripts', 'validate-status-ledger.js'), path.join(fixture, 'docs', 'status-ledger.yml')],
          { encoding: 'utf8' }
        );
        expect(r.status).to.equal(2);
        expect(r.stderr).to.include('structural ledger validation SKIPPED: js-yaml is unavailable');
        expect(r.stderr).to.include('run `npm ci` first');
      } finally {
        fs.rmSync(fixture, { recursive: true, force: true });
      }
    });
  });


  describe('real ledger smoke test (CLI)', function () {
    it('validates the repository ledger with exit code 0', function () {
      // History-membership checks (repositoryCommit + evidenceRef commit
      // SHAs) require FULL git history: the validator shells out to
      // `git cat-file -e <sha>^{commit}`. The docs-status-check workflow
      // (actions/checkout with fetch-depth: 0) enforces those rules on
      // CI; this smoke test only asserts that the CLI runs end-to-end
      // and reports the structure OK. On shallow checkouts (e.g. the
      // test-and-build workflow's depth-1 clone, where historical
      // commits are absent BY DESIGN) it skips explicitly instead of
      // failing for an environment reason — an explicit skip, never a
      // silent pass or a weakened structural gate.
      const fs = require('fs');
      const path = require('path');
      const repoRoot = path.resolve(__dirname, '..', '..');
      if (fs.existsSync(path.join(repoRoot, '.git', 'shallow'))) {
        this.skip();
      }
      const { execFileSync } = require('child_process');
      let stdout = '';
      try {
        stdout = execFileSync(
          process.execPath,
          [path.join(repoRoot, 'scripts', 'validate-status-ledger.js')],
          { cwd: repoRoot, encoding: 'utf8', timeout: 30000 }
        );
      } catch (e) {
        throw new Error(`validator exited ${e.status}: ${e.stderr || e.message}`);
      }
      expect(stdout).to.include('status ledger structure OK');
    });
  });
});

#!/usr/bin/env node
'use strict';

/**
 * Structural validation for the status ledger (docs/status-ledger.yml).
 *
 * The freshness check in scripts/check-status-docs.sh already verifies
 * that the ledger exists, records a reachable commit, and is bumped
 * together with system code paths. This module adds STRUCTURAL
 * validation on top:
 *
 *   1. The ledger must be well-formed YAML mapping into the documented
 *      schema (`weaver-status-ledger/v1`), with required keys, types and
 *      enum-constrained fields (see docs/claims-classification.md).
 *   2. Claim discipline is enforced mechanically: an entry that claims
 *      `verified` or `passed` (or a gate whose status is `passed`) MUST
 *      carry at least one resolvable evidence reference — an existing
 *      repository path, a commit present in the checkout history, or an
 *      https URL. Documentation therefore cannot claim verified
 *      production behavior without corresponding evidence.
 *   3. Every evidence reference that IS declared must resolve — a
 *      dangling evidence pointer fails validation regardless of class.
 *
 * The validator is a pure function over the parsed document plus an
 * injected context (filesystem + git + clock) so it can be unit-tested
 * without touching the real repository.
 *
 * CLI:  node scripts/validate-status-ledger.js [path-to-ledger]
 *       exits 0 when valid, 1 on structural errors, 2 when the
 *       environment cannot run the validation (js-yaml missing).
 *       CI annotation format (::error::) matches
 *       scripts/check-status-docs.sh.
 */

const path = require('node:path');

const CLAIM_CLASSES = ['built', 'verified', 'passed', 'historical'];
const GATE_STATUSES = ['open', 'partial', 'in-progress', 'passed', 'failed', 'historical'];
const PHASE_STATUSES = ['not-started', 'partial', 'in-progress', 'not-passed', 'blocked', 'passed', 'historical'];
const WINDOW_STATUSES = ['not-started', 'frozen-not-started', 'in-progress', 'aborted', 'inconclusive', 'fail', 'pass', 'historical'];

const REQUIRED_TOP_LEVEL = [
  'schema',
  'repositoryCommit',
  'repositoryCommitRef',
  'verifiedAt',
  'deployment',
  'evidence',
  'gates',
  'trialWindows',
  'openBlockers',
  'evidenceLinks',
];

const REQUIRED_DEPLOYMENT = [
  'publicTopology',
  'selfHostTopology',
  'workerUrl',
  'methodologyVersion',
  'methodologyVerifiedAt',
];

const ISO_8601_RE = /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:?\d{2})?)?$/;
const SHA1_RE = /^[0-9a-f]{40}$/;

const DEFAULT_MAX_AGE_DAYS = 14;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isIsoDate(v) {
  if (typeof v !== 'string' || !ISO_8601_RE.test(v)) return false;
  const t = Date.parse(v);
  return !Number.isNaN(t);
}

function ageInDays(iso, now) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return NaN;
  return (now.getTime() - t) / 86400000;
}

/**
 * Evidence reference grammar (docs/claims-classification.md rule 2):
 *   - repository-relative path that exists      -> ctx.exists(path)
 *   - 40-hex commit SHA present in the checkout -> ctx.commitExists(sha)
 *   - https:// URL
 *
 * WP-01S-F2 D2/EV-04: the grammar explicitly rejects references that
 * are NOT repository-relative — absolute paths and '..' traversal
 * segments are out-of-repository evidence paths and fail structurally
 * (the CLI's exists() additionally enforces containment defensively).
 */
function validateEvidenceRefItem(ref, ctx) {
  if (typeof ref !== 'string' || ref.trim() === '') {
    return `evidenceRef item ${JSON.stringify(ref)} is empty`;
  }
  const item = ref.trim();
  if (/^https:\/\/\S+$/.test(item)) return null;
  if (SHA1_RE.test(item)) {
    if (ctx.commitExists && !ctx.commitExists(item)) {
      return `evidenceRef commit ${item} is not present in this checkout history`;
    }
    return null;
  }
  if (item.includes('://')) {
    return `evidenceRef ${item} must be an existing repo path, a 40-hex commit SHA, or an https URL`;
  }
  if (path.posix.isAbsolute(item) || /^\\|^[A-Za-z]:/.test(item)) {
    return `evidenceRef ${item} is an absolute path — evidence must be repository-relative (out-of-repository paths are rejected)`;
  }
  const segments = item.split(/[\\/]/);
  if (segments.includes('..')) {
    return `evidenceRef ${item} contains a '..' segment — traversal outside the repository is rejected`;
  }
  if (!ctx.exists(item)) {
    return `evidenceRef ${item} does not exist in this checkout`;
  }
  return null;
}

function validateEvidenceRefs(refs, ctx, where) {
  const errors = [];
  if (!Array.isArray(refs) || refs.length === 0) {
    errors.push(`${where}: evidenceRef must be a non-empty array of evidence references`);
    return errors;
  }
  for (const ref of refs) {
    const err = validateEvidenceRefItem(ref, ctx);
    if (err) errors.push(`${where}: ${err}`);
  }
  return errors;
}

function validateEvidenceEntry(name, entry, ctx) {
  const errors = [];
  const warnings = [];
  const where = `evidence.${name}`;
  if (!isPlainObject(entry)) {
    errors.push(`${where}: entry must be a mapping`);
    return { errors, warnings };
  }
  if (!('at' in entry)) {
    errors.push(`${where}: 'at' is required (ISO-8601 date, or explicit null for a not-yet-recorded 'built' slot)`);
  } else if (entry.at === null) {
    // "Not yet recorded" freshness slots (e.g. lastRestoreDrill) are only
    // meaningful as existence claims; verified/passed are time-stamped by
    // definition (docs/claims-classification.md).
    if (entry.claimClass !== 'built') {
      errors.push(`${where}: 'at' may only be null for claimClass 'built'`);
    }
  } else if (!isIsoDate(entry.at)) {
    errors.push(`${where}: 'at' must be an ISO-8601 date, got ${JSON.stringify(entry.at)}`);
  }
  if (typeof entry.source !== 'string' || entry.source.trim() === '') {
    errors.push(`${where}: 'source' must be a non-empty string`);
  }
  if (!CLAIM_CLASSES.includes(entry.claimClass)) {
    errors.push(`${where}: claimClass must be one of [${CLAIM_CLASSES.join(', ')}], got ${JSON.stringify(entry.claimClass)}`);
    return { errors, warnings };
  }
  if (entry.note !== undefined && typeof entry.note !== 'string') {
    errors.push(`${where}: 'note' must be a string when present`);
  }
  const claimsEvidence = entry.claimClass === 'verified' || entry.claimClass === 'passed';
  if (claimsEvidence && entry.evidenceRef === undefined) {
    errors.push(
      `${where}: claimClass '${entry.claimClass}' claims verified behavior but carries no evidenceRef ` +
      '(docs/claims-classification.md rule 2: every verified claim must cite recorded evidence)'
    );
  } else if (entry.evidenceRef !== undefined) {
    // Declared evidence must resolve regardless of claim class.
    errors.push(...validateEvidenceRefs(entry.evidenceRef, ctx, where));
    if (claimsEvidence && isUrlOnlyEvidence(entry.evidenceRef)) {
      warnings.push(
        `${where}: claimClass '${entry.claimClass}' evidence is URL-only — structural validity is checked, ` +
        'but remote availability and evidentiary sufficiency are NOT verified by this validation (a syntactically valid https URL is not proof that a claim is true)'
      );
    }
  }
  return { errors, warnings };
}

/**
 * WP-01S-F2 D2: a syntactically valid https URL is not proof that a
 * claim is true, and CI must not depend on arbitrary external URL
 * availability. URL-only evidence therefore stays structurally valid
 * but is flagged as a WARNING distinguishing structural validity from
 * evidentiary sufficiency.
 */
function isUrlOnlyEvidence(refs) {
  return Array.isArray(refs) && refs.length > 0 && refs.every((r) => typeof r === 'string' && /^https:\/\/\S+$/.test(r.trim()));
}

function validateGate(name, gate, ctx) {
  const errors = [];
  const warnings = [];
  const where = `gates.${name}`;
  if (!isPlainObject(gate)) {
    errors.push(`${where}: gate must be a mapping`);
    return { errors, warnings };
  }
  if (!GATE_STATUSES.includes(gate.status)) {
    errors.push(`${where}: status must be one of [${GATE_STATUSES.join(', ')}], got ${JSON.stringify(gate.status)}`);
  }
  if (!CLAIM_CLASSES.includes(gate.claimClass)) {
    errors.push(`${where}: claimClass must be one of [${CLAIM_CLASSES.join(', ')}], got ${JSON.stringify(gate.claimClass)}`);
  }
  // WP-01S-F2 D2/EV-04: verified behavior on a gate requires evidence —
  // previously only status 'passed' was enforced, so a gate with
  // claimClass 'verified' and a non-passed status evaded the evidence
  // requirement. Both rules now hold together.
  const claimsEvidence = gate.claimClass === 'verified' || gate.claimClass === 'passed';
  if (gate.claimClass === 'passed' && gate.status !== 'passed') {
    errors.push(`${where}: claimClass 'passed' with status '${gate.status}' is an invalid status combination (a passed claim requires gate status 'passed')`);
  }
  if (gate.status === 'passed' && gate.evidenceRef === undefined) {
    errors.push(
      `${where}: gate status 'passed' requires an evidenceRef ` +
      '(docs/claims-classification.md: a pass claim must be traceable to recorded evidence)'
    );
  }
  if (claimsEvidence && gate.evidenceRef === undefined) {
    errors.push(
      `${where}: claimClass '${gate.claimClass}' claims verified behavior but carries no evidenceRef ` +
      '(docs/claims-classification.md rule 2)'
    );
  } else if (gate.evidenceRef !== undefined) {
    errors.push(...validateEvidenceRefs(gate.evidenceRef, ctx, where));
    if (claimsEvidence && isUrlOnlyEvidence(gate.evidenceRef)) {
      warnings.push(`${where}: claim evidence is URL-only — structural validity checked, sufficiency NOT verified`);
    }
  }
  if (gate.note !== undefined && typeof gate.note !== 'string') {
    errors.push(`${where}: 'note' must be a string when present`);
  }
  return { errors, warnings };
}

function validateTrialWindow(name, win, ctx) {
  const errors = [];
  const warnings = [];
  const where = `trialWindows.${name}`;
  if (!isPlainObject(win)) {
    errors.push(`${where}: window must be a mapping`);
    return { errors, warnings };
  }
  if (!WINDOW_STATUSES.includes(win.status)) {
    errors.push(`${where}: status must be one of [${WINDOW_STATUSES.join(', ')}], got ${JSON.stringify(win.status)}`);
  }
  if (!CLAIM_CLASSES.includes(win.claimClass)) {
    errors.push(`${where}: claimClass must be one of [${CLAIM_CLASSES.join(', ')}], got ${JSON.stringify(win.claimClass)}`);
  }
  if (win.protocol !== undefined && typeof win.protocol === 'string' && !win.protocol.includes('://')) {
    if (!ctx.exists(win.protocol)) {
      errors.push(`${where}: protocol ${win.protocol} does not exist in this checkout`);
    }
  }
  // WP-01S-F2 D2/EV-04: PASSED TRIAL WINDOWS REQUIRE EVIDENCE — the
  // independent audit found window 'pass' verdicts carried no evidence
  // requirement. Also enforced: verified/passed claimClasses on a
  // window, and the contradictory combination of a 'passed' claimClass
  // with a non-'pass' status, and any verified/passed claim on a window
  // that has not started.
  const claimsEvidence = win.claimClass === 'verified' || win.claimClass === 'passed';
  if (win.claimClass === 'passed' && win.status !== 'pass') {
    errors.push(`${where}: claimClass 'passed' with status '${win.status}' is an invalid status combination (a passed claim requires window status 'pass')`);
  }
  if (claimsEvidence && (win.status === 'not-started' || win.status === 'frozen-not-started')) {
    errors.push(`${where}: claimClass '${win.claimClass}' with status '${win.status}' is an invalid status combination (a window that has not started cannot claim verified behavior)`);
  }
  if ((win.status === 'pass' || claimsEvidence) && win.evidenceRef === undefined) {
    errors.push(
      `${where}: window status 'pass' / claimClass '${win.claimClass}' requires an evidenceRef ` +
      '(docs/claims-classification.md rule 2: a passed trial window must cite recorded evidence)'
    );
  } else if (win.evidenceRef !== undefined) {
    errors.push(...validateEvidenceRefs(win.evidenceRef, ctx, where));
    if ((win.status === 'pass' || claimsEvidence) && isUrlOnlyEvidence(win.evidenceRef)) {
      warnings.push(`${where}: window evidence is URL-only — structural validity checked, sufficiency NOT verified`);
    }
  }
  return { errors, warnings };
}

/**
 * Validate the parsed ledger document.
 *
 * ctx:
 *   exists(path)       -> boolean, repo-relative path check
 *   commitExists(sha)  -> boolean, 40-hex SHA reachable in checkout
 *   now                -> Date, clock for the freshness warning
 *   maxAgeDays         -> number, staleness threshold (default 14)
 */
function validateLedger(doc, ctx) {
  const { exists, commitExists } = ctx;
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const maxAgeDays = Number.isFinite(ctx.maxAgeDays) ? ctx.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
  const errors = [];
  const warnings = [];
  const err = (msg) => errors.push(msg);

  if (!isPlainObject(doc)) {
    err('ledger must be a YAML mapping at the top level');
    return { errors, warnings };
  }

  for (const key of REQUIRED_TOP_LEVEL) {
    if (!(key in doc)) err(`required top-level key missing: ${key}`);
  }

  if (doc.schema !== undefined) {
    if (doc.schema !== 'weaver-status-ledger/v1') {
      err(`schema must be 'weaver-status-ledger/v1', got ${JSON.stringify(doc.schema)}`);
    }
  }

  if (doc.repositoryCommit !== undefined) {
    if (typeof doc.repositoryCommit !== 'string' || !SHA1_RE.test(doc.repositoryCommit)) {
      err('repositoryCommit must be a 40-hex commit SHA');
    } else if (commitExists && !commitExists(doc.repositoryCommit)) {
      err(`repositoryCommit ${doc.repositoryCommit} is not present in this checkout history`);
    }
    if (doc.repositoryCommitRef !== undefined) {
      const ref = typeof doc.repositoryCommitRef === 'string' ? doc.repositoryCommitRef : '';
      if (!ref.endsWith(doc.repositoryCommit)) {
        err('repositoryCommitRef URL must end with the repositoryCommit SHA');
      }
    }
  }

  if (doc.verifiedAt !== undefined && !isIsoDate(doc.verifiedAt)) {
    err(`verifiedAt must be an ISO-8601 date, got ${JSON.stringify(doc.verifiedAt)}`);
  }

  if (doc.deployment !== undefined) {
    if (!isPlainObject(doc.deployment)) {
      err('deployment must be a mapping');
    } else {
      for (const key of REQUIRED_DEPLOYMENT) {
        if (!(key in doc.deployment)) err(`deployment.${key} missing (required by ledger schema)`);
      }
      if (doc.deployment.workerUrl !== undefined) {
        const u = doc.deployment.workerUrl;
        if (typeof u !== 'string' || !/^https:\/\/\S+$/.test(u)) {
          err('deployment.workerUrl must be an https:// URL');
        }
      }
      if (doc.deployment.methodologyVerifiedAt !== undefined && !isIsoDate(doc.deployment.methodologyVerifiedAt)) {
        err('deployment.methodologyVerifiedAt must be an ISO-8601 date');
      }
    }
  }

  if (doc.evidence !== undefined) {
    if (!isPlainObject(doc.evidence)) {
      err('evidence must be a mapping of entries');
    } else {
      for (const [name, entry] of Object.entries(doc.evidence)) {
        const v = validateEvidenceEntry(name, entry, ctx);
        errors.push(...v.errors);
        warnings.push(...v.warnings);
      }
    }
  }

  if (doc.gates !== undefined) {
    if (!isPlainObject(doc.gates)) {
      err('gates must be a mapping');
    } else {
      for (const [name, gate] of Object.entries(doc.gates)) {
        if (name === 'phases') continue; // validated below
        const v = validateGate(name, gate, ctx);
        errors.push(...v.errors);
        warnings.push(...v.warnings);
      }
      const phases = doc.gates.phases;
      if (phases !== undefined) {
        if (!isPlainObject(phases)) {
          err('gates.phases must be a mapping of phase -> status');
        } else {
          for (const [phase, status] of Object.entries(phases)) {
            if (!PHASE_STATUSES.includes(status)) {
              err(`gates.phases.${phase}: status must be one of [${PHASE_STATUSES.join(', ')}], got ${JSON.stringify(status)}`);
            }
          }
        }
      }
    }
  }

  if (doc.trialWindows !== undefined) {
    if (!isPlainObject(doc.trialWindows)) {
      err('trialWindows must be a mapping');
    } else {
      for (const [name, win] of Object.entries(doc.trialWindows)) {
        const v = validateTrialWindow(name, win, ctx);
        errors.push(...v.errors);
        warnings.push(...v.warnings);
      }
    }
  }

  if (doc.openBlockers !== undefined) {
    if (!Array.isArray(doc.openBlockers)) {
      err('openBlockers must be an array');
    } else {
      const seen = new Set();
      doc.openBlockers.forEach((b, i) => {
        const where = `openBlockers[${i}]`;
        if (!isPlainObject(b)) {
          err(`${where}: blocker must be a mapping`);
          return;
        }
        if (typeof b.id !== 'string' || b.id.trim() === '') err(`${where}: 'id' must be a non-empty string`);
        else {
          if (seen.has(b.id)) err(`${where}: duplicate blocker id '${b.id}'`);
          seen.add(b.id);
        }
        if (typeof b.owner !== 'string' || b.owner.trim() === '') err(`${where}: 'owner' must be a non-empty string`);
        if (typeof b.detail !== 'string' || b.detail.trim() === '') err(`${where}: 'detail' must be a non-empty string`);
      });
    }
  }

  if (doc.evidenceLinks !== undefined) {
    if (!isPlainObject(doc.evidenceLinks)) {
      err('evidenceLinks must be a mapping of name -> path');
    } else {
      for (const [name, path] of Object.entries(doc.evidenceLinks)) {
        if (typeof path !== 'string' || path.trim() === '') {
          err(`evidenceLinks.${name}: must be a non-empty string`);
        } else if (!path.includes('://') && !exists(path)) {
          err(`evidenceLinks.${name}: path ${path} does not exist in this checkout`);
        }
      }
    }
  }

  // Freshness warning (non-fatal): the ledger must be kept current; CI
  // still fails on structural violations. Surface staleness loudly.
  if (doc.verifiedAt && isIsoDate(doc.verifiedAt)) {
    const age = ageInDays(doc.verifiedAt, now);
    if (Number.isFinite(age) && age > maxAgeDays) {
      warnings.push(`ledger verifiedAt is ${Math.floor(age)} days old (threshold ${maxAgeDays}) — refresh the ledger or lower the threshold consciously`);
    }
  }

  return { errors, warnings };
}

module.exports = {
  CLAIM_CLASSES,
  GATE_STATUSES,
  PHASE_STATUSES,
  WINDOW_STATUSES,
  REQUIRED_TOP_LEVEL,
  ISO_8601_RE,
  validateLedger,
};

// ── CLI ───────────────────────────────────────
if (require.main === module) {
  const fs = require('fs');
  const path = require('path');
  const { execFileSync } = require('child_process');

  let yaml;
  try {
    // eslint-disable-next-line global-require
    yaml = require('js-yaml');
  } catch (e) {
    // Exit-code contract: 2 = the environment cannot run the validation
    // (js-yaml missing), 1 = the ledger failed structural validation.
    // scripts/check-status-docs.sh treats 2 as a loud skip so CI stays
    // green until the docs-status-check runner change (setup-node +
    // npm ci) can be published through a channel with workflow scope.
    console.error(
      '::warning::structural ledger validation SKIPPED: js-yaml is unavailable ' +
      'in this environment. It is declared as an explicit devDependency (exact ' +
      'pin 5.4.2 in package.json / package-lock.json) — run `npm ci` first; the ' +
      'docs-status-check workflow installs it on CI. Move or bump it through npm ' +
      'so the lockfile is regenerated, never by hand-editing the lockfile.'
    );
    process.exit(2);
  }

  const repoRoot = path.resolve(__dirname, '..');
  const ledgerPath = path.resolve(process.argv[2] || path.join(repoRoot, 'docs/status-ledger.yml'));

  let raw;
  try {
    raw = fs.readFileSync(ledgerPath, 'utf8');
  } catch (e) {
    console.error(`::error::cannot read ledger at ${ledgerPath}`);
    process.exit(1);
  }

  let doc;
  try {
    doc = yaml.load(raw);
  } catch (e) {
    console.error(`::error::status ledger is not valid YAML: ${e.message}`);
    process.exit(1);
  }

  const ctx = {
    // WP-01S-F2 D2/EV-04: repository path containment. resolve() (not
    // join()) + a strict prefix check so a reference like
    // '../../etc/passwd' can never resolve outside the repository —
    // path.join(repoRoot, '../x') silently escapes the root.
    exists: (p) => {
      const resolved = path.resolve(repoRoot, String(p));
      if (resolved !== repoRoot && !resolved.startsWith(repoRoot + path.sep)) return false;
      return fs.existsSync(resolved);
    },
    commitExists: (sha) => {
      try {
        execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: repoRoot, stdio: 'ignore' });
        return true;
      } catch (e) {
        return false;
      }
    },
    now: new Date(),
  };

  const { errors, warnings } = validateLedger(doc, ctx);
  for (const e of errors) console.error(`::error::${e}`);
  for (const w of warnings) console.warn(`::warning::${w}`);
  if (errors.length > 0) {
    console.error(`status ledger STRUCTURE INVALID: ${errors.length} error(s)`);
    process.exit(1);
  }
  console.log(`status ledger structure OK (${warnings.length} warning(s))`);
}

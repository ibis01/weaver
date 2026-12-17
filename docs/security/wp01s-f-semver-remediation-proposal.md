# Worker Dependency Advisory Remediation Proposal — semver (S3-F)

Status: prepared under the `worker-changes-hold` blocker. This document
PROPOSES changes; **no file under `cf-worker/` was modified on this
branch**, and no deployment is authorized or performed. The prepared
artifacts are referenced below with SHA-256 digests so the change can be
applied byte-exactly in the soak-end deploy window.

## 1. Advisory

| Field | Value |
| --- | --- |
| Advisory | GHSA-rfgr-cjwv-66j6 (alias CVE-2026-137201) |
| Package | `semver` (node-semver) |
| Class | Regular Expression Denial of Service (ReDoS) in range parsing |
| CVSS | CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H — 6.2 Moderate |
| Affected ranges | `7.0.0 – 7.8.5` (plus older lines fixed in 5.7.3 / 6.3.2) |
| Fixed in | **7.8.6** |

## 2. Affected component and reachability

`cf-worker/package-lock.json` pins the hoisted `node_modules/semver` at
**7.8.5**, inside the affected range. The single in-tree dependency that
requests semver is `sharp` (`^7.8.5`, itself an override of the
manifest), pulled by the dev-tooling chain:

```
cf-worker
└── @cloudflare/vitest-plugin 1.9.2          (devDependency)
    └── miniflare 5.20261123.1-beta
        └── sharp 0.35.5 (manifest override)
            └── semver 7.8.5   ← vulnerable, hoisted
```

**Runtime exposure: none.** The deployed Worker is `cf-worker/index.js`
(+ `src/`); its only import is a relative module (`./src/meme-alert.js`)
— no npm package is bundled or required at worker runtime, so `semver`
is not present in the deployed artifact. The advisory is confined to the
**dev/test tooling** (vitest worker pool) used by maintainers and CI.

**Exploitability:** ReDoS in range parsing requires attacker-influenced
semver range input; in this chain ranges come from the repository's own
package manifests. Practical risk is limited to pathological manifest
inputs during development/CI (dev-only, local attack vector — consistent
with the advisory's AV:L CVSS). No user-facing or production surface is
reachable.

## 3. Proposed remediation (smallest compatible change)

1. `cf-worker/package.json` — add one override (protects future
   re-resolutions from regressing below the fix version):

   ```json
   "overrides": {
     "sharp": "0.35.5",
     "ws": "8.23.2",
     "semver": "^7.8.6"
   }
   ```

2. `cf-worker/package-lock.json` — regenerate with npm (NOT hand-edited):
   `npm install` inside `cf-worker/`. The regenerated lockfile moves the
   hoisted `node_modules/semver` entry to **7.8.6** (which also satisfies
   sharp's declared `^7.8.5` range); all other entries are unchanged.

Prepared artifacts (validated in an out-of-tree sandbox copy; the frozen
tree was untouched):

| Artifact | SHA-256 |
| --- | --- |
| `cf-worker-package.proposed.json` | see `weaver-wp01sf-evidence/` manifest below |
| `cf-worker-package-lock.proposed.json` | `cc61157762166cf7e9b34991dfeedd82c418e46df554c114621ae09bd79d8235` |
| Manifest diff | 11 lines (single `semver: "^7.8.6"` override line) |
| Lockfile diff | 15 lines (semver `version`/`resolved`/`integrity` only) |

An even smaller alternative exists — a lockfile-only bump of the semver
entry to 7.8.6 (no manifest change) — but it does not guard future
re-resolutions; the override form is proposed because it matches the
maintainer instruction already recorded in `docs/status-ledger.yml`
(`wp01srRemediation`, R7) and keeps the fix stable across lockfile
regenerations.

## 4. Validation evidence (sandbox copy, baseline `d49490e` tree)

| Check | Result |
| --- | --- |
| `npm install` with override applied | clean (workerd postinstall note only) |
| Installed `semver` version | **7.8.6** |
| `npm audit` (cf-worker) | **0 vulnerabilities** (was 1 moderate) |
| Worker suite (`vitest run`) | **43/43 passing** (4 files) |
| Lockfile size | 133,566 bytes (unchanged) |

## 5. Application procedure (for the authorized deploy window)

1. Confirm the `worker-changes-hold` blocker has been lifted by the
   maintainer (soak-end deploy window, one atomic change).
2. Apply the manifest override exactly as in §3.1 (or copy
   `cf-worker-package.proposed.json`).
3. Copy `cf-worker-package-lock.proposed.json` (SHA-256 above) or
   regenerate: `cd cf-worker && npm install`.
4. Run `npm audit` (expect 0) and `npm test` (expect 43/43).
5. Bump `docs/status-ledger.yml` in the same commit (system-path
   discipline: `cf-worker/` is a system path) and land through PR review.
6. Deploy only via `deploy-worker.yml` with its environment gate and
   smoke tests; record the release manifest artifact.

This proposal deliberately does NOT bundle the change into WP-01S-F:
publishing `cf-worker/**` on this branch would violate the standing
freeze, and the earlier attempt to carry the 134 KB lockfile through the
publishing channel failed on byte integrity — the artifacts and digests
here remove that obstacle for the authorized window.

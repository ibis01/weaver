# 2026-12-27 branch reconciliation

Baseline: `733cce82c029d0e713081be1e8a57bbd5c09c0be` (WA-01 #94 merged).
Inventory: 182 remote heads; 142 generated news snapshot heads, 40 other heads including main.
News snapshots are transient generated data, not parallel releases. Do not merge old news snapshots over current application code. Leave refs intact for archival and automation purposes.

- #83 (BD-07): active intelligence work; preserve its fixed proof and frozen research. Not safe to merge before the bounded live proof is accepted.
- #86: superseded by merged #87 and #88. The remaining divergent paths include outdated receipt/control files, prior WA-01 workflow bytes, a test-only helper export and an obsolete worker test harness. Do not forward-merge them over the current production contract.
- #89, #90, #92, #93: consolidate the exact axios 1.23.0 lockfile update and pinned checkout 7.0.1/upload-artifact 7.0.2/github-script 9.0.0 in the remaining UX workflows. Github-script uses the injected client and only built-in fs/crypto imports. No worker, data, intelligence or runtime UI changes.
- #91: blocked by npm ERESOLVE in run 52088950716: @msw/cloudflare 0.2.0 requires MSW >=3; main's MSW is 2.15.0. Do not force installation. Worker changes remain on the ledger's soak-end deployment hold.
- Historical squashed branches (CodeQL sync, probe, release manifest, phase truth, dependency maintenance, Vitest validation, governance) are already represented by newer main functionality. In particular the older probe branch would regress the freshness/content checks. The old README amendment is historical, and temporary BD-07 branch remains an archival test tree. No automatic reference deletion.
- Active UX work must remain separate from this maintenance branch; no UX-03 edits.

Acceptance: all required exact-head PR checks must pass before merge; the manual UX workflows still require their normal execution to exercise the updated action versions. No paid API calls or changes to frozen experiment data.

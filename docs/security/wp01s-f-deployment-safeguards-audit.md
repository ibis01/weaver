# Deployment Safeguards Audit (S6) — read-only investigation

Status: WP-01S-F task S6. This audit is strictly read-only: no workflow,
configuration, deployment, or credential was changed. Evidence sources:
workflow sources at branch HEAD `d49490e…` (plus the WP-01S-F changeset),
`docs/release-matrix.md`, `docs/deployment-runbook.md`,
`docs/deployment-blueprint.md`, `docs/observability-plan.md`,
`docs/status-ledger.yml` (`openBlockers`), and PR #78 CI check names.

## 1. Deployment authorization model

| Control | State at HEAD | Evidence |
| --- | --- | --- |
| Deploy entry point | `deploy-worker.yml` — two-stage: `validate-worker` (wrangler dry-runs of BOTH configs, no credentials) → `deploy-production` | `.github/workflows/deploy-worker.yml` |
| Environment gate | `deploy-production` GitHub environment declared on both deploy and rollback jobs; intended required-reviewer + main-only branch policy | workflow sources; **plan limitation**: environment-protection API endpoints return 404 on this account plan, so the reviewer requirement cannot be verified or enforced via API from this environment (ledger blocker `environment-reviewers`; fallback controls documented in `docs/release-matrix.md`) |
| Credential gate | HARD-FAIL when `CLOUDFLARE_API_TOKEN` secret is unset — both deploy and rollback refuse to run ("no more silent green self-skip") | hard-gate steps in both workflows |
| Token state | `CLOUDFLARE_API_TOKEN` is **absent** from repository secrets (ledger blocker `deploy-credentials`), so production deploys are fail-closed today; the soak-end deploy window must configure it before the worker changes land | ledger `openBlockers.deploy-credentials` |
| Concurrency | deploy + rollback share the `deploy-production` concurrency group (serialized, no cancel-in-progress) — a rollback cannot race a deploy | workflow sources |
| Trigger scope | Deploy runs on push to `main` touching `cf-worker/**`, `wrangler.jsonc`, `_headers`, `.assetsignore`, or manual dispatch — never on PR branches | workflow `on:` block |

**Verdict: fail-closed and properly gated on the GitHub Actions path.**
The unverifiable-reviewer plan limitation and the missing token are
honestly recorded as blockers rather than silently accepted.

## 2. Cloudflare automatic deployment (connector path)

- PR #78 CI carries a **Workers Builds** check — the Cloudflare Git
  connector is active on non-main branches, i.e. an automatic build
  channel outside GitHub Actions exists.
- The connector has a documented failure history: it twice produced an
  **assets-only** deployment of `weaver-proxy` (2026-11-24, commits
  `f90b0c3`, `083c8b7`) that served repo-root files while every script
  route returned empty-404 — recorded in the root `wrangler.jsonc`
  header.
- Mitigation in place: the root-level `wrangler.jsonc` makes any
  repo-root `wrangler deploy` fully deterministic (script + assets +
  bindings with `run_worker_first` route pinning), so a wrangler-based
  connector deploy now includes the script. The connector mirrors
  cf-worker bindings (KV `MEME_ALERTS`, D1 `weaver_snapshots`, 15-min
  cron) and pins **preview** bindings to separate preview KV/D1
  resources, so branch builds cannot contaminate production data.
- **Residual risk (documented, not remediated here):** the connector
  path bypasses the `deploy-production` environment gate and the four
  smoke tests on automatic main pushes; it remains an automatic
  deployment surface with weaker authorization than the Actions path.
  Any change to connector behavior requires Cloudflare dashboard
  access, which this audit environment does not hold (operator-verifiable).

## 3. Credential requirements (no values stored in-repo)

| Credential | Where required | State |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | deploy-worker.yml + rollback-worker.yml (hard gates) | absent → deploys fail-closed (blocker recorded) |
| `WEAVER_ADMIN_TOKEN` | worker runtime (`/provenance` fail-closed: 403, or 503 when unconfigured — smoke test D asserts this) | operator-configured |
| `ALERT_WEBHOOK_URL` | probe notify + telemetry webhook (operator-configured, https-only, takes no user input) | optional |
| Previously exposed credentials | ledger blocker `token-rotation` | must remain revoked; no credential material is stored in this repository |

## 4. Rollback readiness

- Fast path: `rollback-worker.yml` — `wrangler rollback` to a recorded
  Version ID or to the immediately previous version. Safety properties:
  same `deploy-production` environment gate; hard credential gate;
  **non-empty audited reason required** (sanitized before shell use);
  version-id format validated so free text never reaches the shell as an
  argument; post-rollback smoke test asserts `discovery-v3` is live.
- Slow path: redeploy the last known-good commit via the regular deploy
  workflow.
- Evidence: each deploy writes a `RELEASE_MANIFEST.md` artifact (commit,
  bundle digest, previous + deployed Version ID, four smoke outcomes,
  rollback pointer) retained **90 days**; `release-manifest.yml` can
  additionally record lockfile/bundle digests, CycloneDX SBOMs and audit
  results per release.
- **Untested-in-anger caveat:** no rollback drill has been executed
  (`lastRestoreDrill` slot is `null` in the ledger; procedure exists at
  `docs/restore-drill-runbook.md`). The restore drill remains an open
  acceptance item, not a readiness claim.

## 5. Monitoring

- `probe.yml` runs every 15 minutes against the live worker: health
  (`ok` + discovery-v3 + freshness ≤ 15 min), CORS preflight, validation
  gate, read path, **snapshot content gate** (tokens > 0,
  `sourceCounts` sum > 0, `_meta.errors == []`), bundle complete-download
  (≥ 700,000 B) and asset security headers.
- Alerting policy: **two consecutive** failed probes trigger a notify job —
  `ALERT_WEBHOOK_URL` when configured, plus a rolling operator-visible
  `probe-alert` GitHub issue (single issue, updated per failure streak).
- Doc-consistency observation: `docs/observability-plan.md` §2 lists "no
  synthetic monitoring" as a gap, which predates the probe hardening;
  the plan's P0 detectors (deploy-failure webhook, backup watchdog) are
  still planned. The ledger (authoritative) already records the probe
  content gate as `built`.

## 6. Findings and recommended follow-ups (no changes made in this wave)

1. **Connector path parity (medium):** the Cloudflare connector remains an
   automatic deployment channel outside the environment-gate + smoke-test
   perimeter. Follow-up: disable the connector for `main` (deploy only via
   `deploy-worker.yml`) or wire connector builds to the same smoke suite —
   requires Cloudflare dashboard access; record the decision in the release matrix.
2. **Environment reviewer enforcement (medium):** `deploy-production`
   reviewers cannot be configured/verified via API on this plan; when the
   plan allows it, configure the required reviewer and upgrade the ledger
   entry from `built` to `verified` with evidence.
3. **Rollback/restore drill (medium):** execute the restore drill per
   `docs/restore-drill-runbook.md` and record it in the ledger
   (`lastRestoreDrill` is still `null`).
4. **Deploy smoke webhook (low):** implement observability-plan P0 item 1
   (post smoke-test failures to `ALERT_WEBHOOK_URL`).
5. **Token rotation attestation (low):** record operator confirmation that
   previously exposed credentials remain revoked.

None of these findings blocks the current security branch: deploys are
fail-closed today (missing token), and the branch changes no deployment
behavior.

# E7 guarded transport source review (not registered)

This document is a **registration design, not an executable workflow**. No
file is added under `.github/workflows`. Neither #112 nor #83 is merged.
The reviewed 100-call plan remains SHA-256
`55abd271fe8347f3d8b0010a9546bdf604d04bd4f52f6dde157e02e468eacbf5`.
The 80-call alternative remains rejected. All ten exact holdouts must be
retained; scientific negatives, provider refusals, mismatches and unavailable
state remain visible. No new classification or predictive claim.

## Source and guard

`buyer-holdout-e7-guarded-v1.js` offers a fixture-injected mock transport.
The future `actual()` entrypoint is not reachable from the CLI. It refuses
anything except an exact manual workflow dispatch on the reviewed E7 branch,
attempt 1, explicit owner-approved SHA matching github.sha and workflow SHA,
the reviewed plan fingerprint, free-only attestation, confirmed single-dispatch
guard and approved private-retention path. It verifies the E4
ZIP hash and extracted archive/receipt anchors plus the exact 83,945,632-byte
user E6 JSONL and ten root matches before reading provider endpoints. Exact
source verification is not optional. No URLs, arbitrary provider messages,
header values, errors, raw calldata or credentials are output. Only strict
HTTPS allowlisted Infura/Alchemy routes and exact pinned request methods/params
are used. Timeouts, monotonic pacing, 100/50 limits and cost estimates, body
caps, duplicate JSON key rejection, HTTP/RPC errors, normalized pair mismatch,
journal or capture failure stop the run without retry or fallback. Any received
partial oversized body is not sealed as complete; observed partial byte count
is reported. Scientific diagnostics are not buyer acceptance.

Private capture uses mode 0700 output directory and 0600 exclusive files,
fsync before recording complete frame. Per-frame exact raw SHA-256/length,
request digest and chain digest are in sanitized evidence. The offline
private-capture verifier re-reads every bounded frame, checks names, bytes,
hashes, exact request order and chain, and refuses tamper/truncation/extra
files before the sanitized result is marked complete. Raw provider bodies
are not public artifacts, and the future retention/access path must be approved.
No raw trace or calldata was committed. Actual provider billing is not
independently verified; free-tier attestation is required and no paid use
authorized.

## Registration draft (deliberately incomplete)

The future file name must be `bd-07-e7-holdout-v1.yml`, aligned with
the guard and branch below. This skeleton is documentation only and
explicitly blocks at the unresolved secure source/retention stage. Do not copy
it onto main or dispatch it as-is.

```yaml
name: BD-07 E7 fixed ten-holdout v1
on:
  workflow_dispatch:
    inputs:
      approved_sha:
        required: true
        type: string
      confirm_free_tier:
        required: true
        type: boolean
        default: false
permissions:
  contents: read
  actions: read
concurrency:
  group: bd07-e7-holdout-v1
  cancel-in-progress: false
jobs:
  holdout-once:
    if: ${{ github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/research/e7-ten-holdout-driver-review' && github.run_attempt == '1' && inputs.approved_sha == github.sha && inputs.confirm_free_tier == true }}
    runs-on: ubuntu-24.04
    timeout-minutes: 70
    steps:
      - name: Deliberately blocked until exact reviewed source gates are complete
        run: exit 1
```

Required reviewed stages, in this order:

1. Validate repository, branch, exact approved SHA, workflow SHA/ref, first
   attempt, version/plan hash and owner free-only attestation before checkout.
   Checkout exact reviewed SHA with credential persistence disabled; verify
   source SHA, pinned plan and exact allowed diff (registration YAML and
   receipt-only changes). Run offline fixtures with fetch explicitly disabled.
2. Read-only GitHub run-list duplicate guard before provider secrets:
   same workflow and branch, event workflow_dispatch, exact current run
   identity and attempt 1; reject any prior version dispatch, even failed.
   If pagination or GitHub API access prevents full verification, stop.
3. Retrieve E4 artifact 18006627103, run 52180011204, exact ZIP
   SHA-256 a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580;
   verify outer manifest and extracted frames. Stage only in private runner
   directory `e7-verified-source/e4.zip` and `e4-extracted`.
4. **BLOCKER:** exact user-provided E6 trace exists in authorized Library
   workspace, not in GitHub runner. Do not put its bytes, private file links,
   credentials, or signed URLs in public Git history. Establish an authorized
   private transfer to `e7-verified-source/e6-original.jsonl`. Verify exact
   original SHA and 10 roots against E4, with all provider credentials absent.
   Also establish how private raw response bytes are retained for independent
   later verification; never upload them to a public workflow artifact. If
   either path is unavailable, stay blocked without any live request.
5. Only after all above gates and separate owner live approval, a single
   provider-secret step would set `BD07_E7_APPROVED_SHA`,
   `BD07_E7_FREE_TIER_CONFIRMED=true`, `BD07_E7_VERSION=v1`,
   `BD07_E7_PLAN_SHA` (exact reviewed hash), `BD07_E7_SINGLE_DISPATCH_GUARD_CONFIRMED=true`
   and `BD07_E7_PRIVATE_RETENTION_CONFIRMED=true` only after their
   respective gates pass; environment secrets
   `BD07_PRIMARY_RPC_URL` and `BD07_ALCHEMY_RPC_URL` only in that step.
   Invoke reviewed `actual()` once and fail job for any blocked result.
   Never print raw values, URL or exception. It writes to private
   `RUNNER_TEMP/e7-private-results`; publish only sanitized journal/result and
   a checksummed manifest after independently verifying complete frame hashes,
   response budgets, 50 matching pairs, and exact ten diagnostics. Failed
   attempts must also be preserved with truthful counts, no accepted labels.
6. Review actual evidence separately. No automatic merge or prediction.

A future minimal registration PR must be cut from then-current main and
contain exactly matching reviewed workflow YAML, required ledger and genuine
final-byte Gitleaks evidence only. The guarded source remains on stacked
#112, based on #83. The registration cannot activate until explicit separate
owner approval, all exact main-target CI green, and secure source/retention
route proven. Neither #83 nor #112 is a prerequisite merge. The current
stacked PR has local tests only because repository CI filters PRs to main.

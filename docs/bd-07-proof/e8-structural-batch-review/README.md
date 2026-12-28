# E8 exact 48-event structural batch: private local runner source review

This is separate from E7's accepted six annotations and E5i's one accepted
annotation. Owner approved **48-case offline preparation only** on
2026-12-28 11:03:24 UTC (approval event SHA-256
`d70c0791840351bbe1e42a199168d0c40e5d83cbd83a379283d06cb6eeddb743`).
No permission to make a new provider request, merge, execute a live workflow
or accept another classification. Existing seven annotations and all 7,629
other E4 swap events' unresolved state are unchanged.

## Exact selection and review hashes

* Private manifest SHA-256:
  `6b6b33be70441c3b8e2616ae976bd7d0ca2df5296a3cf5042a250e736d376347`.
* Row selection digest:
  `b0b661fde1004062db868ccfa3e669d42ef160d11a89bcb1d501951e219f4b9c`.
* Fresh request-list fingerprint:
  `e8b74b758cf92577747a7c5ea77a61c225249b0d00e3955254ce0f1b356467ff`.
* Original E4, E5a, E6, E7 plan, result and accepted receipt hashes remain
  bound by the manifest and source checks. The complete manifest and original
  private evidence are **not** committed to this public repository.

The exact offline derivation verifies all 1,756 immutable archive frames
and 104,533 trace rows. Universe: 1,868 E6 structural priorities. Selection
was predeclared before state/price retrieval: SHA-256 of
`E8-structural-v1:` + canonical event ID, ascending first 16 in each
V2/V3 × direct-root selector present/absent stratum. Requires prior pool
creation, archived parent header, complete trace and exact transfer links.
Ten prior reviewed events, 38 same-block pool-creation candidates and 107
without the captured parent header were excluded. Neither price deviation,
return, future outcomes nor a new classification was used to rank.

| Stratum | Eligible | Fixed sample |
|---|---:|---:|
| V2 direct-root | 0 | 0 |
| V2 other-root | 1512 | 16 |
| V3 direct-root | 45 | 16 |
| V3 other-root | 156 | 16 |

Sixteen empty V2 direct-root slots are not reallocated. No substitution.
48 transactions, 41 blocks, eight pools, 48 native/WETH **structural
funding signals**, not economic attribution. The original E7 fixed ten
and E5i remain separate, not selected again. E7's six/ten is diagnostic,
not an estimated population yield.

## Bounds

240 row-level dual request keys reduce to 221 exact distinct keys, then
nine exact E7 state keys reused after fresh private raw-response recheck.
Add a fresh chain-ID request per provider. Exactly 213 planned fresh RPC
pairs = **426 maximum logical requests, 426 HTTP envelopes, 213 per provider**.
Per provider: 48 transaction envelopes, 116 historical calls, 48 historical
account-code requests, one chain ID. No new trace or receipt requests.

Infura 16,965 expected credits (17,100 hard estimate cap), Alchemy 4,936
billing/4,941 throughput CU (5,100 hard caps); $0 approved paid spend,
free quota and paid overages disabled must be separately owner-attested.
Actual billing not independently verified. One attempt, sequential,
1,500/2,000ms minimum after each response, 30-second request timeout,
90-minute wall time, fixed allowed HTTPS endpoints, no HTTP redirect,
no batch, no retry/fallback, no scope changes, 512KiB per response,
213MiB aggregate and at least 1GiB free private disk. The native code
path consumes a durable private one-attempt lock *before* issuing.
Unknown/refusal blocks clean completion; no retry even on 429.

## Private owner path, not executed in source review

The local runner is `scripts/bd-07-proof/buyer-batch-e8-local-v1.js`.
No workflow registration, no GitHub dispatch, no provider secrets on this
branch. Only the exact reviewed clean checkout is accepted. Existing
E7 private source directory contains `e4.zip`, `e4-extracted/` and
`e6-original.jsonl`. The owner must securely copy the separately supplied
exact manifest to `e8-plan.json` in that directory, chmod 0600. Directory
is 0700. No raw trace/response or credentials are published.

The **offline** `--verify <private-source-dir> <reviewed-sha>` command
rehashes the exact E4 ZIP and E6 bytes, streams the original 1,756 frames
and all 104,533 trace rows, verifies selected receipt/event/pool/parent
anchors and exact transfer paths, plus rechecks original E7 private
consent, lock, sanitized result/journal and all 100 sealed raw response
bodies for the 50 normalized independent pairs. It reads the prior
E7 private result from the existing owner-only state directory and
will refuse if missing or altered. Only nine exact method/parameter
(especially parent-hash) keys can be reused. The fresh E8 plan is
byte-pinned, not user-editable or a configurable RPC query tool.

A separate explicit permission is required before live execution.
The source has a TTY-only consent path and durable E8 local lock; default
invocation refuses. Neither consent nor capture was invoked during review.
No raw E7 bytes were uploaded to this environment, so its full local-owner
preflight remains an owner-PC prerequisite, never simulated as a real pass.

## Verification: offline only

Two exact private derivations yielded identical manifest bytes.
JS anchored all 48 rows, 41 parent headers, receipt/log transfer links,
7,035 trace transactions and 104,533 trace rows against the original
archive. Exact private manifest + source root calldata were exercised
using injected **mock** responses only (global fetch disabled), with
426 outputs, 213 matching fixture pairs, 9 prior sanitized evidence
keys, 852 exact attempt-journal entries and 426 synthetic raw frames.
These are not new provider responses. The independent raw-body E7
recheck still runs on the owner PC before execution; here the exact
E7 sanitized result was used solely for fixture review. Sixteen public
synthetic no-network tests cover complete scope, strict response and
state validation, refusal/lock and tamper cases. See
`exact-private-manifest-mock-review.json` for the additional exact-plan
injected mock evidence. No raw original traces, response bodies,
keys or local paths in either public fixture or report.

At substantive evidence review (not selection), preserve the frozen
exact price-deviation <=10% rule, parent state V2 reserve/V3 slot0 with
token order/decimals, actual funding/terminal transfer same subtree,
return/forward and single signer ambiguity. Parent state is not an
intra-block trace, single-source E6 traces are still single-source,
no signature or beneficial ownership inferred. Keep every new row
UNRESOLVED until separate owner evidence acceptance. No population,
training, predictive or outcome claim. Stacked source review intentionally
not a main merge; existing main-only workflow triggers are unchanged.

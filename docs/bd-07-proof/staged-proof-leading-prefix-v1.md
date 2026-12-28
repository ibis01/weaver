# Proposed staged proof: fixed leading 1,000-block prefix v1

The original full proof is **BLOCKED**, not passed: see the
[exact failed-run diagnostic](run-52144713072-full-proof-diagnostic.md).
The fixed original interval and prior artifacts remain immutable.

## Proposed stage, not an original-scope acceptance

This candidate is specified before issuing any stage RPC calls:
the first 1,000 contiguous blocks of the original preregistered range,
**20,000,000–20,000,999 inclusive**. Its leading-prefix rule uses only the
original start and fixed length, never searches for favorable events,
tokens, outcomes, activity or protocol distribution. One tenth of the
original interval offers a smaller bounded engineering demonstration;
it does not imply one tenth of the actual event volume or guarantee
the cap fits. The prior full inventory only provides aggregate P/H,
not the stage's inventory. Actual stage P/T/H is unknown.

Same chain 1, V2/V3 factories, newly discovered pools in this stage
only, validated real swap receipt evidence, complete coverage from
pool creation through stage end, no duplicate event IDs or gaps,
nonempty V2 and V3 swap evidence, independently corroborated one V2
and one V3 receipt per completed replay, clean-1/clean-2/interrupted
exit 10/durable resume/finalize with matching event, pool, coverage and
observed-header digests. All cumulative attempts count under the same
hard 2,000-call cap and admission lower bound `20+3(P+T+H)`. The
Infura/Alchemy endpoint guards, 1,500ms serial pacing, zero paid
budget, 510,000 estimated Infura credit and 240 Alchemy CU ceilings
remain unchanged from the reviewed full-proof provider amendment.
The owner must newly confirm free-only endpoints with sufficient
unused quotas and no paid overages. No new live calls are authorized
by this proposed document.

The stage is isolated by a separately named manual-only workflow,
explicit stage-specific approval/version variables, pinned scope
JSON, distinct checkpoint digest and output directory; a full-scope
checkpoint or budget cannot authorize a stage. Stage-only manifest
records `originalFullProofAccepted:false` even if every staged
assertion passes. Original Cloudflare/PublicNode and Infura/Alchemy
full-proof workflows and receipts are untouched.

**Stop rule:** no automatic scope shrink, interval sliding, fixture
replacement, result cherry-picking or retry of a blocked stage. If
this stage is too dense, has missing protocol evidence, insufficient
rows for a real deterministic interruption, provider failure or
coverage/digest mismatch, retain the failed receipt and remain
BLOCKED. A subsequent scope/design change is a new owner decision,
not an extension of this approval.

## Efficient future original 10k proof — separate research options

1. **Batch pool log queries by bounded address groups and protocol
   topic.** Infura's official [eth_getLogs constraints](https://docs.infura.io/reference/ethereum/json-rpc-methods/eth_getlogs/)
   document address arrays, parameter count, result-count and query
   duration limits; the existing probe did not establish batch capacity.
   Build an offline canonical partition of each required pool's
   creation-to-end interval into disjoint shards grouped by protocol and
   address. Validate every returned log against exact pool address,
   version topic, creation block, range and immutable event identity.
   Split only on documented provider constraints and deterministically
   partition address groups or block ranges. A successful empty shard is
   evidence only if valid response and coverage is recorded for every
   included pool; missing/failed shard remains UNKNOWN. Require exact
   complete coverage and deduplicate only identical canonical events,
   rejecting conflicting duplicates. Receipt reuse may reduce repeat
   RPCs within a replay, including a configuration-bound persisted
   receipt cache across the intentional interruption, but never share
   live evidence between clean independent replays. Do not replace
   receipt/header validation with event heuristics. Preserve actual
   per-protocol independent receipt crosschecks in each replay. Compare
   batched and original scanner canonical evidence offline across
   sparse/dense/multiscope, duplicated/omitted/reorg and range-limited
   fixtures. Actual provider capacity, coverage completeness and
   total request savings are unproven.
2. **Preregister a revised request ceiling for the original 10k range.**
   Existing scanner lower bound is already 3,614 before any swaps;
   a revised ceiling must conservatively include unknown T, H beyond
   creation blocks, adaptive splits, retries, all replay passes,
   reconciliation and explicit provider credit/time limits. Obtain
   owner approval for a separate frozen plan with evidence-based
   budget, no paid fallback and verified free-plan headroom; do not
   change the original 2,000-cap claim, relax identity/coverage or
   silently retry. Provider accounts' published free quotas do not
   establish a particular larger safe cap or billing state.

Neither option is implemented or authorized here. No original full
proof success, generalized economic buyer attribution, predictive
intelligence or collector launch is implied by this stage.

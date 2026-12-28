# E7 fixed ten-holdout source review (offline only)

This branch is based on the scoped E5i evidence branch, not main. The first source review adds no workflow or network transport. The later
guarded transport review is described separately in
[guarded-transport-review.md](guarded-transport-review.md); no workflow or activation.
Nothing here authorizes a live dispatch, registration, merge, or new buyer label.
The existing scoped one-recipient acceptance and 7,635 unresolved swap events
remain unchanged. The raw E6 trace is user-owned evidence, not a repository file.

## Frozen input and budget

The immutable repository projection is `preregistration-v1.json`, SHA-256
`55abd271fe8347f3d8b0010a9546bdf604d04bd4f52f6dde157e02e468eacbf5`.
Original owner-review draft SHA-256 is
`beddda760cefd7e6a81b3f61860a7d791cfc1c4657f71e50cf329e21e23deb8d`.
Only field names for public contract addresses and projection provenance changed;
all selection/order/values/budgets are identical; no Gitleaks rule changed.
The untouched holdout digest is
`2b48c828c276a6d8f44f5550f2f9a77dbac50e3d0a28a05e30f1ca4fc8970914`.
The E6 source is 83,945,632 original JSONL bytes, 104,533 rows, SHA-256
`b7fd124871f54ab02bb8774b7e53c7bd007e257433d8123a592e6e902af4eb7c`.
The E4 archive, E6 trace, and existing exact receipt lineage remain separate.
Every candidate is counted in rank order, including scientific negatives.
No replacement, retry, fallback, added account/contract or post-hoc filtering.

Use the recommended 100-call plan, not the 80-call alternative. The alternative
would omit per-parent canonical WETH decimals reads and is rejected for this
review. Each of 10 preregistered transactions would require, **only after
separate approval and a new guarded transport review**, paired Infura and
Alchemy envelopes, parent hash-bound slot0, target decimals, WETH decimals,
and origin code. Fixed 100 total logical/HTTP maximum, 50 per role, estimated
4,000 Infura credits and 1,180 Alchemy billing/throughput CUs; $0 paid only.
512 KiB per response, 50 MiB total raw response cap, 30 seconds per call,
55-minute total driver wall, 1.5/2 second spacing after preceding response.
Free quota and disabled paid overages would require owner attestation. Provider
billing is not independently verified by the driver. No actual calls made.

## Source and fixtures

`buyer-holdout-e7-v1.js verify-prerequisites <accepted E4 extraction>
<original E6 JSONL>` works entirely offline. It re-verifies existing archive
anchors, rederives the outcome-blind holdout, verifies each selected independent
bulk receipt and primary header, checks exact E6 raw byte digest and all 10
trace-root identities/hash. It must be run against the retained authorized raw
file; its SHA and lineage are not interchangeable with a reserialized copy.
`verify-fixture <mock JSON>` accepts only fixture transcripts with exact request
order and canonical JSON body bytes, reserves each attempt against all limits
and produces per-attempt response byte hashes and a chained frame manifest.
The exact original fixture file must be preserved by the caller; the output
manifest contains fingerprints, not raw calldata or credentials. This fixture-only module has
**no live adapter**; the separate guarded transport review does not register
any workflow. Future live registration must independently verify
prerequisites before any secret is made available, capture real bytes durably,
reject malformed/duplicate keys without requiring canonical provider formatting,
and preserve failed attempts and exact byte manifests. This review is not that
registration or a provider capability claim.

Independent pairs are validated on normalized envelopes and full canonical
state, not vague symbol matches. Scientific disagreement with archived price
diagnostics is evidence to review, not license to drop a transaction. Exact
gross-native/parent price comparison is diagnostic; net economic funding,
same-call subtree, signer status and frozen exclusions still need evidence.
Empty code is historical account state only; not proof of human or beneficial
ownership. The trace source is single-source BigQuery. A covered trace does
not establish an independent origin or state. No formal PEPE gate, population
evaluation, outcome, training or prediction is accepted.

The fixed ten all have exact E6 traced input/output links. Six of ten gross
native values are within the 10% archived last-prior-Swap diagnostic; one of
these outputs to a different trace address. Eight last swaps are in the parent,
two earlier. These are not live historical-state results. All ten remain
in the sample, whether negative or unproven.

# BD-07 reviewed dispatch and evidence handling

Status: live proof **not executed**.

Reconciliation with current main retains the fixed proof configuration and proof
program byte-for-byte. Branch pushes execute offline fixtures only. The live
proof job requires a manual workflow_dispatch on
`docs/bd-00-reference-architecture`, with `approved_sha` equal to the actual
checked-out commit SHA. A wrong ref or input fails the fixture authorization
step. Checkout credentials are not persisted, repository permissions are
read-only and results are uploaded to an Actions artifact for human review.
There is no automatic commit or push. After a successful, independently reviewed
run, its genuine evidence may be committed to the proof PR in a separate reviewed
commit; a failed run must not be described as proof acceptance.

GitHub requires a workflow_dispatch workflow file on the default branch before
manual dispatch is available. PR #83 must not be merged merely to register the
workflow. A separate minimal reviewed PR can register the same guarded
read-only workflow on main, with the usual ledger and exact-byte scan receipt.
It cannot run the live proof from main because of the explicit branch guard.
After registration and required CI, confirm the exact source SHA and receive
owner approval for it. Dispatch the branch, using that identical SHA as the
input, once and only once. Inspect artifact provenance against the run ID,
checkout SHA and committed proof configuration before review.

No paid providers, economic buyer classification, frozen PEPE evidence,
production collector, or unrelated research changes are authorized here.

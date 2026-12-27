# Leading-prefix stage: budget admission failed with useful partial evidence

[Run 52148439486](https://github.com/ibis01/weaver/actions/runs/52148439486)
executed the owner-approved exact head `adc152fadfdc3b87ef6fe20ae2a47d60871a6335`,
fixed leading interval 20,000,000–20,000,999 inclusive, chain 1, under the
same hard cumulative 2,000 logical RPC ceiling. Stage config SHA-256:
`04fbe547390b679165ea47e27aa43bf29cb68ff1232f95b0bd93d8e6cbe20924`.
The original 10,000-block scope remains separately BLOCKED.

The [complete sanitized ZIP](stage-proof-evidence/run-52148439486/diagnostics.zip)
is exactly independently downloaded artifact 17991836630, 63,803 bytes,
ZIP SHA-256 `ab836219f5cd6accd1afc89f9e5ee397af8e490e4828cbd769b466acc784f60b`.
Exact extracted [admission](stage-proof-evidence/run-52148439486/budget-admission-latest.json),
[failure](stage-proof-evidence/run-52148439486/failure-clean-1.json) and
[cumulative budget](stage-proof-evidence/run-52148439486/budget-state-total.json)
receipts are preserved without reserialization. ZIP contains also the
complete partial checkpoint and telemetry; checkpoint SHA-256
`f27ccd9c3ed97e59d3ab226fd606fdf63abebb1060c3106b40c6dadf9b91cda9`.

## Verified actual result

- Fixture gate passed; **clean replay 1 failed BUDGET_ADMISSION_BLOCKED**.
- All 371 issued primary calls returned HTTP 200 and verified transport,
  zero RPC failures. One chain query, one finalized header, nine logs
  queries (two factory/seven pool) and 360 transaction receipt requests.
  Estimated 31,180 Infura credits; zero Alchemy calls/CUs. Owner confirmed
  free-only plans; actual account billing independently unverified.
- 48 pools discovered (44 V2, four V3), spanning 47 distinct creation blocks.
- The durable partial checkpoint cursor is six completed pools. It contains
  445 V2 decoded, primary-receipt-validated swap rows, 360 distinct
  transaction hashes, 445 unique event IDs and 146 swap-bearing blocks.
  Combined creation/event block union is 182. Two factory and six pool
  coverage intervals are COMPLETE in that partial checkpoint; rows and
  pool creation blocks are chain 1 and within the fixed stage interval.
  It has zero V3 swap rows; it is not a completed replay.
- The seventh pool logs were queried but receipts were not issued for that
  pool after the admission bound rose to P=48, T=441 known distinct swap
  transactions, H=186 known distinct observed blocks. The bound includes
  unvalidated newly queried log identities, not extra accepted swaps.
  `20 + 3(48+441+186)=2,045`, already 45 above the frozen ceiling.
  41 pools remained unqueried, 42 not completed. The gate did not advance
  the seventh pool checkpoint.
- Explicit stage-wide UNKNOWN budget coverage, no clean-1 result,
  clean-2/interrupted/resume/finalize all skipped, no deterministic
  interruption proof or replay equality, zero independent Alchemy receipts.

**Verdict: STAGE BLOCKED, not provider failure.** The exact stage failure
receipt has `stageAssertionsPassed:false` and `originalFullProofAccepted:false`.
The 445 partial V2 swap rows are not buyer attribution, resolved outcomes,
independent validation or a representative dataset. Preserve the receipt;
do not retry unchanged or select a new narrower interval based on this result.

## Archive security review

The exact committed file-tree Gitleaks 8.30.1 repository-policy scan
includes the ZIP's exact bytes in its manifest. As an additional
independent check, all six extracted JSON/JSONL members were scanned
separately. That raw extraction scan reported 984 generic-api-key
heuristic hits, all in `clean-1-checkpoint.json`. Every reported line
was independently checked against its parsed field/type: 492
`token0` and 492 `token1`, each exactly a public 20-byte Ethereum
contract address. No other fields, rule IDs or files were flagged.
These are classified as on-chain-address false positives, not
credentials. The archive bytes and repository scanner policy are
unchanged. No provider URLs or credentials were included in the
sanitized evidence.

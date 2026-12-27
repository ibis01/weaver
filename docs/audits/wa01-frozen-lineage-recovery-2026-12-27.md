# WA-01 — frozen lineage recovery (2026-12-27)

Audited baseline: 35d445222157883ca8567e7717df1754ae4964e0.

## Observations reproduced before the repair

- Current v11: 416 checks, zero unclassified differences, exit 0.
- Current v12 wrapper: exit 1; original v11 SHA-256 84bc0953e147169412c7d520bf99b6c6c3cd6f2ee8d8a7d8f95f26d90eef1c8e differs from current 7966e5a7e6ddb32cea51e0ce3dc77e6b65af6676f24dcbfff1de3ceaafc97616; the old output parser also does not match the amended summary. This does not invalidate the historical artifact.
- Gate 0d freeze: three of four hashes match. The wallet-profiler was changed at 3d00ccb after freeze; current SHA-256 starts 6ab2d8dff9b9; recorded SHA-256 is 1c7ed0cb239693e17f119234649706c4fd49e44269e07e6407773f6bdf36de05.
- Weekly collection last succeeded 2026-11-22 (run 44987695577); five subsequent runs failed, latest run 52055823930 exit 2 on the profiler hash. The state cursor is 26468414. 14 unique buy transaction hashes from four wallets; 10 resolved latest outcomes and four absent outcomes. No interim efficacy calculation performed.
- Gate 0b population freeze: 49 buyers, 1,132 candidates; 76/189 acquisitions unresolved (40.21%), unresolved-ceiling gate false. Negative control pool for Gate 0d absent in the checked-out data/prospective directory. No change to preregistered design.
- Live health/snapshot/alerts returned HTTP 200 at 09:56 UTC; snapshot generated 09:45 UTC, zero tokens, provider errors token-boosts/token-profiles unavailable; zero alerts in last 24 hours. Operational gate remains unverified; no Window 4 start.
- PR #83 head 33ebabb6f177d4e017fe1158d532b67815471330: independently ran all three BD-07 fixture suites; 16/16 passed. Live bounded proof remains unexecuted.

## Proposed recovery

Keep current application runtime and all frozen bytes untouched. The dedicated research workspace is created from the exact committed source tree. Restore only the historical profiler into that isolated workspace using commit d6b80ed2d85359ca9f43bc715d54e70622b8bc17 and verify its *original* recorded hash before using it. The original freeze record still undergoes the existing strict collector validation. No new freeze, cohort, price rule, threshold or attribution is substituted. The current collector and scorer, with their fail-closed safeguards, run only inside this research checkout. The rolling price feed stays unchanged in prepare mode. The proposed workflow publishes only buys/outcomes/state after both stages succeed; no application or freeze record is staged. Main-only, serialized runs prevent concurrent collector publication. Review this explicit workspace separation before enabling collection; no live collection was executed in this patch.

For offline retrospective verification only, reconstruct the exact original verifier and artifact-era price input from 91e002e503b83f23aff5011e4b566a1b8c80a533. This is not a replacement of the corrected current verifier. The v12 wrapper passes 12/12 and its nested historical v11 passes 416/416. All four Gate 0d original hashes match in isolated preparation.

### Commands and observed results

- `bash scripts/oneoff/prepare-frozen-research.sh --verify`: four original freeze hashes and historical v12 chain pass; exit 0.
- `bash scripts/oneoff/prepare-frozen-research.sh --prepare /tmp/new-gate0d-research`: all four original hashes pass; current rolling price and freeze-hashes bytes compare equal to source; no provider call.
- Existing target and target inside source checkout both refused.
- `node scripts/aw-nic-verify-frozen.js`: expected superseded v1.0 failure retained.
- No files in data/prospective, current wallet profiler, corrected v11, cohort, preregistration, BD-07 or Worker modified.

Acceptance remains conditional on exact-head CI, owner approval of the research workflow, and actual resumed provider collection. Gate 0c external acknowledgment remains open; Gate 0b/0d partial; no predictive performance claim.

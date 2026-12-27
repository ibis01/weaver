# E4b offline incremental semantic acquisition and replay adapter

E4a framed storage prototype remains unchanged; no E4a source
modification. E4b is a distinct offline source milestone, not a
live workflow registration or a completed capture. Existing E3
failed run, prior independent repeated-live full/staged proofs and
frozen PEPE research remain blocked/unchanged. No provider calls.

Plan SHA256
5c06780e2844a70879b99bf25b2dc4d51fc9e03079eed7c689be281a5280cfcd
binds exact E4a frame-store plan, chain1 leading fixed 1,000 blocks
20,000,000–20,009,999, 2,000 logical requests, 510,000 estimated
Infura credits, 40,000 Alchemy billing and 1,000,000 throughput CU,
$0 paid. Existing lossless 16MiB result/1GiB raw/256MiB physical
compressed frame-store limits remain. New disk index is explicitly
bounded: SQLite 4,096-byte pages ×32,768 =128MiB hard database
page ceiling, 8MiB page cache, mmap disabled, DELETE rollback
journal, FULL synchronous, file-backed temp; verify actual PRAGMAs
before indexing. DB+journal/WAL/SHM scratch cap 260MiB checked
during/after transactions; no WAL in configured DELETE mode.
Queries use ordered indexes; any temporary distinct-block set
has <=1,000 values by fixed scope. Max 4,096 pool rows and 131,072
event rows, file/page/row ceilings fail closed. This is separate
from compressed capture storage budget, not expanded raw JSON
allocation. A larger actual capture could still hit a cap.

## Implemented offline repair

- capture-semantic-index-v1.js uses Node22 built-in SQLite with
  bounded indexes by canonical event ID, block/log identity,
  pool, block/transaction/log order, and ordered protocol rows.
  Store only normalized target event/pool rows, primary header
  transaction IDs, selected independent receipts and compact
  bulk reconciliation counters. No full collection array,
  receipt map, or duplicated E0 projection. Receive one bounded
  immutable frame at a time; full unrelated receipt logs remain
  losslessly in the corresponding gzip frame, not in disk index
  or memory after verification.
- Reuse E0 pure protocol decoders, header and complete block
  receipt validation, E2 deterministic time/then-address split,
  fixed root windows, observed known-work reservation including
  prior floors for legacy real evidence, exact per-issue logical/
  credit checks and response-anchored rolling pacing.
  Verify exact factory/pool scope, creation boundaries,
  unique event/Block-log IDs. Validate independent prior registry
  and prior final group digest in legacy audit; all applicable
  grouped roots must be completed before coverage. Keep actual
  capped or failed attempts, no implied empty coverage.
- Each primary header checks precise block/log/transaction identity
  and adjacent observed-chain continuity. Each independent block
  receipt response must cover all header transactions once,
  exact status and block/tx identities, contiguous ordered
  global receipt log indices. For target factory/Swap logs,
  use event ID indexed lookup to compare exact normalized value,
  and compare per-block expected vs matched counts to detect any
  missing or extra target log. No loss of full raw sanitized
  receipts. Exactly both first deterministic protocol receipts
  must independently match, and selected full sanitized headers
  match. Same selected-transaction ambiguity remains blocked.
- Stream SHA256 of canonical ordered JSON array rows directly
  from SQLite iterator; exact E0 array bytes for event/pool/
  observed-header digests, exact root-partition coverage digest.
  No aggregate expanded capture/projection in memory. A pool
  registry is bounded by maxPools, observed block lists by the
  1,000-block scope, receipt processing by one <=16MiB result.
  Root completeness is provider success and bidirectional observed
  block evidence, not full cryptographic receipt-root validation
  or guarantee that an entire unobserved log block was not omitted.
- capture-semantic-replay-v1.js has only a mandatory injected
  fixture transport or read-only frame iterator. Mock acquisition
  writes each sanitized record durably before processing and
  maintains bounded DB. Stable exact method/params/sequence,
  outcome, timing, frame digest and ledger rechecked from
  immutable frames. No live HTTP endpoint, credentials, or
  alternate-provider functionality. A real E3 transport can be
  integrated separately once reviewed; not authorized here.
- Interruption occurs at a deterministic completed frame boundary,
  fsync atomic checkpoint binds exact frame-store manifest,
  plan, cursor, prefix frame-chain digest, ledger and partial
  semantic digest. Exit 10. Resume in a fresh bounded index:
  re-verify already captured prefix and checkpoint, then continue
  remaining frames. This is offline restart, not live acquisition
  resume. Clean1/clean2/resume/finalize summaries and all canonical
  digests match exactly. No fake unverified checkpoint acceptance.
- Failed stores cannot run complete replay. Legacy exact archive
  audit is a separate explicitly blocked read-only mode; cannot
  become a completed fixture/live capture or reconstruct missing
  records.

## Actual legacy partial E3 archive read-only verification

import-blocked-e3-frames-v1.py and .js accept only the pinned
E3 ZIP/member SHA, exact file inventory and all 1,078 attempts
in source order. Python reads one legacy JSON attempt at a time
with 32MiB bounded parsing buffer; Node writes one original
canonical compressed frame at a time, bounded frame lines,
verifies committed ledger, seals explicitly legacy blocked.
No expanded aggregate legacy manifest loaded. No missing 194th
block receipt result generated. Only the authorized owner
archive is needed, retained in Library; no large binary duplicate
in public repo. Wrong archive refusal tested.

Reproducible import: 133,296,781 normalized frame bytes,
13,485,834 independent gzip compressed frame bytes, 342,464
journal bytes. Manifest digest
3ac3e9f0316621efbc890fee59b0f7bdb3f273ba332843a5c73e1b14404d28f4,
peak Node RSS 153,064 KiB. The disk semantic audit independently
replayed every one of the 1,078 recorded attempts in exact order,
matching 72,235/3,900/97,025 estimates and last 1,756 logical-call
admission plus exact prior registry and final group checks.
Partial semantic digest:
- Event SHA 46b782de2ed1d17ab450e5517b16d0a6311d7d5c4c4419477b60273c01248d6e
- Pool SHA e434760ab3f669b0173da86aa12d8985c9c879eb9861d185dadfc696e3399098
- Header SHA 4eb48712e4f15264a18dd95fc6f2567c41a088644158a20e48e812570bb2860b
- Coverage digest null, coverageComplete=false.

Exact audit result under e3-failure-evidence/
run-52165337157-e4b-semantic-audit.json. Counts repeat 48 pools,
48 factory logs, 7,212 V2/424 V3 swaps, 868 swap blocks, 870
primary headers, 193 complete bulk blocks (28,545 receipts,
158,686 logs), matched 1,183 swaps +19 factory. Selected verified
0, 675 swap blocks and 6,453 swaps remain uncorroborated.
Source failure CAPTURE_BYTES_EXHAUSTED, adapter RETAINED_BLOCKED_ATTEMPT.
No new live calls, retry, completed coverage, original proof
acceptance or substituted missing data.

## Validated synthetic semantic benchmark and tests

15 E4b offline tests: exact request-sequence/split ledger and
canonical digests differential against original E2/E0, exact
receipt target set and transaction mismatches, malformed/429,
missing protocol, duplicate events, independent-header mismatch,
SQLite page and event cap refusals, valid resealed but changed
request schedule, wrong legacy importer archive, durable actual
process interruption/resume/final equality. 323 combined offline
tests passed including all earlier original/stage/E0/E2/E3/E4a.

capture-semantic-benchmark-v1.js generates deterministic real ABI
fixtures with large unrelated receipt log data lazily per block
(~4MiB each), proving all receipts/identities/target logs still
validated rather than merely compressed or discarded. Exact
target event/pool/coverage digests independently computed from
known small synthetic target rows. Separate write/read processes,
Node --expose-gc (writer fixture transport forces GC before mock
response; replay process has no such callback). Storage/index
metrics below are measurements, not guaranteed production peaks.


| Case | sanitized raw frame bytes | gzip frame bytes | acquisition peak RSS KiB | replay peak RSS KiB | peak index scratch bytes |
|---|---:|---:|---:|---:|---:|
| 40 bulk blocks, 99 frames | 172,169,346 | 206,093 | 143,284 | 255,172 | 4,641,288 |
| 240 bulk blocks, 499 frames, ~0.942GiB raw | 1,011,994,742 | 1,191,296 | 157,148 | 273,204 | 6,550,024 |
| Actual blocked E3 legacy import + read-only audit | 133,296,781 | 13,485,834 | 153,064 import | 249,624 | 53,371,424 |

Final full synthetic 40-block case verified 40 V2+40 V3
target swaps, 80 receipts, 120 total receipt logs, both selected
protocol receipts; acquisition 6.903s, replay 9.698s. Actual
separate-process restart over this exact >128MiB frame source:
clean1 exit0 peak RSS250,928 KiB; clean2 exit0 peak261,208;
interrupted exit10 peak70,384; resume exit0 peak251,376;
finalize exit0 peak245,040. All summaries and canonical hashes
equal. Event digest
49e42c889b995acc9519d1527d677a0e91e3a0cba60edc510ab067e6477bbca7,
pool digest
8aa01757a732bb04451a21c487604aa51b2612a4e46e2e35e327c8ca9051d79c
and coverage digest
25ff6fbcafb91299f1d5ca83ca9c60a35aeb860535f212274c167c4be274e58b.

Near-cap fixture verified all 240 independent bulk block
responses, 480 transaction receipts, 720 full receipt logs,
240 V2 +240 V3 target swaps, both selected per-protocol checks
and same pool/coverage hashes. Canonical event digest
9922de7f961b400daf204e8c4ccf9a6d2123cd4871827a4927a96667d0b1d36a
identical on acquisition/read and independent target generator.
499 logical mock requests, 22,155 estimated Infura credits,
4,840 estimated Alchemy billing/120,045 throughput CU; synthetic
only. Acquisition46.750s/read63.905s. No 1GiB expanded aggregate or
receipt array retained, memory remained similar to smaller case.
Actual legacy audit final 23.342s. The synthetic unrelated data is
highly compressible, not a guarantee of actual compressed disk
fit; E4a poorly compressible max-size benchmark and disk refusal
remain independently tested.

Current verdict **E4b semantic acquisition and offline streaming
replay complete as an injected-mock/read-only adapter**. The
original historical full/stage and E3 live capture remain BLOCKED.
One narrow but substantive next gate: integrate the reviewed E3
HTTP authorization/sanitization transport into a distinctly
versioned framed live adapter and artifact manifest; test that
real transport via mocks with exact prior floors, frame commits
and failed attempts, durable capture metadata, single capture
then incremental E4b replay; no live mode in this E4b source.
A separate exact reviewed workflow registration and explicit
owner dispatch approval would still be required. Do not reuse
or dispatch old E3 workflow; no new probe or collection initiated.

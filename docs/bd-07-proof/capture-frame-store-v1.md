# BD-07E4a lossless framed storage and bounded integrity replay prototype

## E3 failure: exact preserved evidence, not accepted data

[Run 52165337157](https://github.com/ibis01/weaver/actions/runs/52165337157),
exact SHA fa6223a46e168e2fcdc46b6ed393733882d9e1e7, artifact
18000020445: ZIP SHA256
80277465dd67cac4b39d11c04a99cef4e50ccb8198959f4646785b9719017c32,
14,229,536 bytes compressed. Exact original ZIP retained in the
owner's authorized file library, with GitHub artifact source and
hash; no 184MB expanded copy or duplicate 14MB binary added to
public Git history. The original process receipt and file manifest
are preserved byte-for-byte alongside the compact independently
audited summary:

- e3-failure-evidence/run-52165337157-capture-process.json
  SHA 8deb8060298b5ba09a1153879ccb0e3487b55b8f34eea8af2497e5f60c4b0785.
- e3-failure-evidence/run-52165337157-sha256-manifest.txt
  original capture member hashes, including capture-manifest.json
  (183,888,526 bytes, SHA
  74279dabf352d0fd0076716d5fd639dee6249848b33de889d2d19a375055e659).
- e3-failure-evidence/run-52165337157-summary.json
  SHA 9ab683652a7a772b4b0265e45b811fdade387864ac0ca650ce10cb748a65ba02.
  Internal canonical transcript and capture hashes independently
  recomputed and matched.

E3 blocked on CAPTURE_BYTES_EXHAUSTED, not provider/method/rate
failure. All 1,078 HTTP200 envelopes were successful at transport;
1,077 results retained, last block receipt response at 20,000,296
not retained because 133,096,453 bytes were already stored against
134,217,728 (128MiB) ceiling. Exact omitted response size is unknown;
the remaining 1,121,275 bytes could not hold it. Do not reconstruct
or fabricate omitted result. Estimated 72,235 Infura credits,
3,900 Alchemy billing / 97,025 throughput CU. Owner free
confirmation; billing independently unverified. Last prospective
admission 1,756 logical calls, 72,395 Infura credits, 17,420 billing /
434,065 throughput CU; actual final fit is not asserted. Total
elapsed 1,775.261s. No splits, no live reruns.

Independently checked 48 pools (44 V2/4 V3, exact old registry),
two factory root queries and eight grouped pool roots match all
applicable windows of the fixed sample. Primary evidence includes
7,636 distinct Swap logs (7,212 V2/424 V3), 7,035 tx and 868
swap blocks; all 7,684 factory/swap logs match 870 primary
historical headers, zero event-ID duplicates. The partial
193 complete bulk receipt responses independently revalidated
against header transactions/status/log indices: 28,545 receipts,
158,686 total logs, 1,183 matched swaps and 19 matched factory logs.
Remaining 675 swap blocks / 6,453 swaps **uncorroborated**.
No selected dual-provider protocol checks, completed capture,
offline replay or final coverage acceptance. Prior complete-root
primary query results do not prove omitted block completeness.
E3, original 10k and separate repeated-live 1k stage remain
BLOCKED. This archive sizes and tests the repair only; it cannot
fill missing evidence or justify a live resume.

## Observed bytes and proposed bounded storage

Independently gzip-compressed each exact retained sanitized
response (canonical compact sorted-key JSON, level6) offline:

| method | count | raw bytes | independent gzip bytes |
|---|---:|---:|---:|
| chain ID | 2 | 10 | 50 |
| block headers | 872 | 9,385,044 | 5,341,104 |
| complete block receipts | 193 | 117,570,044 | 8,134,395 |
| logs | 10 | 6,141,355 | 731,470 |
| total | 1,077 | 133,096,453 | 14,207,019 |

All 1,078 full attempt frames including metadata: raw
133,296,781, independent gzip 14,380,620 bytes. Largest frame
raw 4,552,592, compressed 247,143. Bulk result raw mean 609,171,
median 274,883, p95 3,240,468, max 4,552,412; compressed mean
42,147, p95 156,799, max 203,100. A crude 868-block linear
projection with observed bulk mean and current nonbulk inventory
is 544,287,021 raw result bytes and 42,656,328 gzip result bytes.
Density elsewhere is unknown; this is not a guarantee or new
proof. Original request cap remains 2,000.

Versioned offline prototype plan SHA
596f1b1850727cea31a411d39811898ec0cf5760dc229fba65aa6c1d554d9d40
keeps chain1, 20,000,000–20,009,999, prior E3 plan and exact
blocked archive hashes, 2,000 logical frames, Infura 510,000
estimated credits, Alchemy 40,000 billing/1,000,000 throughput CU
and $0 paid. Proposed bounded storage: 16MiB serialized RPC
result (unchanged), 16MiB+64KiB raw attempt frame, 17MiB max
compressed frame, 1GiB aggregate raw frames (~2x rough forecast),
256MiB total compressed disk including metadata reservation
(252MiB compressed frame data + ≤2MiB manifest + ≤2MiB journal),
metadata ≤512KiB. Approximately 6x rough compressed forecast.
These bounds are explicit refusal points, not unlimited memory
or a simple 128MiB constant bump. Future transport still needs
streaming 16MiB response ceiling, time cap, pre-issue budget
reservation, byte admission and separate approval. Committed
frame ledger recomputes frozen method costs; real future
attempt accounting must independently include any response
which could not be durably written.

## Implemented E4a: immutable independent frames

capture-frame-store-v1.js writes each sanitized attempt as one
canonical UTF-8 JSON record compressed independently with gzip
level6. Record source semantics are unchanged; no field
deduplication/lossy discard. This is lossless *sanitized* record
content, not raw provider JSON text. Mandatory sequential identity,
role/method allowlist, safe status/outcome, strict field shape and
result/frame limits; cumulative raw, compressed, metadata and
frame limits. No default network transport or secret handling.

Before finalizing each chunk: stage compressed file exclusively,
incrementally count and hash compressed bytes, abort on limits,
fsync, then atomic rename and directory fsync. Append and fsync
descriptor to journal (sequence, role/method/outcome, exact raw
and compressed bytes, independent SHA256s). Ordered frame-chain
commitment over every descriptor plus canonical top-level manifest
digest. Blocked write can seal retained durable prefix explicitly
blocked; an interrupted journal/orphan or corruption cannot be
accepted. Crash-recovery for live writes is deliberately not
authorized. Manifest/file hashes need an independently trusted
outer artifact digest to establish provenance; they are not a
signature against an attacker who rewrites all content and hashes.

Reader validates bounded metadata, exact descriptor order,
journal, file inventory, regular files/no symlink, all caps and
committed cost ledger before opening gzip chunks. Decompress one
frame at a time, verify compressed/raw counts and hashes, abort
before retaining output over descriptor or fixed per-frame
limit, check canonical JSON bytes and strict record fields.
A small gzip bomb cannot force unbounded allocation. Incremental
iterator returns only one parsed frame; caller must not accumulate
it. Integrity verification reads all frames without creating a
single expanded capture JSON. Future semantic reducer must also
be incremental; file integrity alone is NOT coverage acceptance.

capture-frame-fixture-replay-v1.js provides a differential small
fixture compatibility adapter (strict ≤16MiB raw aggregate / ≤128
frames, otherwise refuse before materialization). It recreates
E2 mock request sequence from streamed frame iterator, preserves
split attempt counts and exact E2/E0 canonical event/pool/coverage
and clean1/2/interruption/resume summaries. This small fixture
path intentionally uses E2's in-memory validator after size
admission; it is **not a full-size or live replay adapter**.
Existing E2 true process exit10/fsync checkpoint tests continue
unchanged. A large capture cannot invoke the legacy compatibility
adapter.

22 hostile/normal prototype tests cover frame roundtrip, exact
fixture differential, corruption, truncation (including resealed),
noncanonical or reordered data, missing/extra/symlink/temp
files, journal/manifest tamper, resealed cap raising, expansion
bomb, frame-count/result/aggregate and compressed-disk refusal,
blocked imports and crash-without-seal. No provider calls.
308 combined offline fixtures passed across original/E0/E2/E3/E4a.

## Bounded synthetic storage measurements (not RPC semantics)

Run capture-frame-store-benchmark-v1.js with separate write/read
processes using Node --expose-gc. Both cases use the full existing
16MiB serialized-result limit and deterministic maximum-size
synthetic records; explicit GC between frames. These are codec/
integrity stress cases, **not valid on-chain receipt fixtures**.
Linux process peak RSS in KiB:

| case | expanded frame bytes | total on disk | write peak RSS | read peak RSS | write/read time |
|---|---:|---:|---:|---:|---:|
| 12 poorly compressible max-size frames | 201,328,395 | 151,645,408 | 231,408 | 330,284 | 15.474s / 15.809s |
| 63 compressible max-size frames, ~0.984GiB raw | 1,056,974,163 | 1,078,155 | 212,968 | 330,104 | 21.753s / 42.105s |

The 63-frame integrity reader expanded ~1.057GB cumulatively
but peaked ~322MiB RSS (including Node runtime), no raw aggregate
materialization. RSS remained similar to the much smaller case.
These are measured on the engineering environment with explicit
GC, not a guaranteed production peak. Full semantic reducer may
require additional bounded index memory/disk and needs its own
measured proof.

## Next implementation gate E4b (not delivered by this prototype)

A separate offline semantic acquisition/replay adapter must replace
E2's aggregate attempts/receipt map/derived raw projection, not
simply increase its in-memory capture limit.

1. Keep exact E2 deterministic factory/window/address partition
   planner, known prior 411/384 block floors, registry and prior
   final group digest checks, same chain/range and budget. Meter
   every pre-issued attempt durably; persist its sanitized frame
   losslessly, never treat a missing frame/failed write as success.
   Keep root/leaf coverage and split proof as compact metadata;
   no implicit empty ranges or unrecorded retries.
2. Use a bounded disk-backed index (proposed SQLite with explicit
   maximum DB page count, small page cache, file-backed temp and
   bounded scratch/journal) keyed by canonical event ID,
   block/transaction/log and pool identity. Store normalized
   event and pool rows, per-block header transaction arrays and
   compact coverage intervals; do not keep all raw receipts or
   aggregate log-response arrays in RAM. Strict index disk and
   row bounds must fail closed. Node SQLite support and exact cap
   behavior must be verified offline before adoption.
3. For each independent bulk receipt frame, retrieve its exact
   prior primary header and expected block event rows by index.
   Verify every receipt transaction count/index/hash, success
   status and all global log identities/order, no missed or extra
   target factory/swap logs; preserve full original sanitized
   receipt frame on disk. Discard only in-memory working copy;
   retain/check selected complete protocol receipts independently.
   Recompute canonical event/pool/coverage SHA with streaming
   ordered rows (same E0 canonical JSON array bytes), no full
   aggregate JSON. Differential small fixtures must match E0 and
   E2 exactly; large comparable synthetic receipts must preserve
   full validation, not just hash transport.
4. Offline replay consumes exact immutable ordered frames,
   verifies method/params/response order and ledger/partition,
   rebuilds index incrementally on each of separate clean1,
   clean2 and interruption/resume processes. Durable checkpoint
   binds manifest, cursor, prefix commitment and state; resume
   may deterministically reverify prefix in a fresh index before
   continuing, with no network. Exit10 only after valid durable
   partial checkpoint. Reject corruption, mismatch, truncation,
   compressed/expanded/index/record/credit exhaustion, unknown
   coverage. Match canonical event/pool/coverage and full summary,
   retain nonempty V2/V3 and actual independent receipt checks.
5. Verify real E3 archived partial only as failure regression
   inputs, never completing missing records or granting acceptance.
   Need measured memory/disk for a full synthetic semantic replay
   beyond 128MiB, then a later guarded transport integration and
   independent review. No new live request or registration now;
   new capture would require exact new SHA and separate owner
   approval, preserving prior blocked outcome.

Current verdict **E4a prototype complete offline; E4b semantic
adapter and live readiness NOT established**. No production
collector, workflow activation, dispatch, merge or research
methodology change.

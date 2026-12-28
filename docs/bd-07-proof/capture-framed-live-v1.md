# E4c guarded framed single-capture integration (offline candidate)

E3 remains BLOCKED `CAPTURE_BYTES_EXHAUSTED` at 1,078 HTTP 200
envelopes, 1,077 retained results; 675 of 868 swap blocks were still
uncorroborated. Preserve the exact published E3 ZIP SHA256
`80277465dd67cac4b39d11c04a99cef4e50ccb8198959f4646785b9719017c32`
and the existing partial audit. No missing receipt, coverage, original
study, staged proof or frozen PEPE evidence is reconstructed or altered.

E4c is a separate source candidate, not an accepted live capture,
not registered on main, and not an authorization to execute. It binds
the unchanged E3 transport, E4a storage, E4b semantic index plans and
failed archive using plan SHA256
`a075acd8fa558a8ef92b83f5ba242847ba114172eb3b1772d8f0ba3fd86bd9cc`.
The exact scope is chain 1, blocks **20,000,000–20,000,999** (1,000),
both factories/protocols. The earlier original 10,000-block repeated-live
proof and original staged repeated-live proof remain separately blocked.

## Guarded transport and storage contract

- Distinct CLI capture requires GitHub Actions manual dispatch, the fixed
  evidence branch, first attempt only, exact approved SHA, explicit free
  tier attestation and version v1. CLI rejects cap, output path, clock,
  endpoint or transport overrides. No workflow invokes this CLI yet.
  Injected mock HTTP is a separate explicit fixture mode with zero live
  calls, never reclassified as live evidence.
- Reuse reviewed E3 allowlisted HTTPS Infura/Alchemy endpoints, exact
  role/method/params, no batch/retry/fallback, 1.5s primary/2s independent
  spacing anchored after preceding completed response, rolling estimated
  provider throughput caps, 30s per request and 100min capture wall cap.
  Never store endpoints, credentials, untrusted errors or extra response
  fields. The 2,000 logical RPC, 510,000 Infura credits, 40,000 Alchemy
  billing CU, 1,000,000 throughput CU and $0 paid ceilings stay fixed.
  The existing prior registry/group root evidence and mandatory known
  work admission floors still apply to actual capture. Insufficient
  admission, uncertain rate, failed receipt or any incomplete coverage
  blocks; provider billing is not independently verified.
- Each issued attempt uses the lossless compressed frame store, not the
  old aggregate document. 16MiB sanitized RPC result, 16MiB+64KiB raw
  frame, 17MiB compressed frame, 1GiB raw aggregate, 256MiB total frame
  disk, separate 4MiB transport journal, and 260MiB semantic scratch
  (128MiB SQLite page ceiling, 8MiB cache, 4,096 pools and 131,072 target
  events). Reserve room for one worst-case frame before another request.
  Physical disk caps, raw expansion caps, row bounds, and logical
  budgets fail closed. No aggregate raw document or aggregate receipt map.
- Append/fsync distinct reservation, pre-fetch issuance and retained
  frame receipt in a separate bounded journal. Issuance accounting
  conservatively counts an attempt before network transmission; retained
  frame is independently hashed over canonical uncompressed and gzip
  bytes, with ordered descriptor chain. A complete capture must have
  equal reserved/issued/retained logical counts and exact cost ledgers;
  unknown/missing results can never become a complete capture. An
  interrupted or crashed acquisition cannot be reused to resume network
  capture. The journal records no sensitive URL/token/provider body.
- Original E3 monolithic and E4a/b prototype frame formats are incompatible
  with guarded evidence; no implicit legacy conversion. The compact
  manifest binds plan/source SHA, scope, evidence mode, frame manifest
  and chain, transport journal bytes/hash, semantic summary and all cost
  counters. Captured frames retain all required sanitized block receipts
  including unrelated logs. Canonical header/transaction/receipt/log
  identity and coverage are checked by the disk index, including both
  deterministic selected protocol receipts, every observed independent
  bulk block, exact counts/digests and no duplicate events. Provider
  completeness of root queries is not full cryptographic receipt-root
  validation or independent full-log coverage of unobserved blocks.
- Offline replay opens the immutable complete framed format only. It
  revalidates every frame/journal/role/method/param/issuance/admission
  record, transport sanitization, ledger, exact E2 scheduler/coverage
  and semantic digest. Offline interrupted process exits 10, fsynced
  checkpoint proves prefix frame chain, ledger and partial disk-index
  digest; fresh process verifies prefix, then remaining frames. Clean1,
  clean2, resume and a final re-verifier require identical event, pool,
  coverage, header and receipt accounting. This is single capture/offline
  replay, not independent repeated live collection. All acceptance flags
  stay false and owner review remains required.

## Offline measurements

Combined standalone BD-07 fixture suites: 355/355. E4c explicitly tests
manual/branch/first-attempt/SHA/version/free guards, endpoint allowlist,
old schema refusal, tampered journal rejection, full mocked transport,
three separate offline replay processes, incomplete receipts, header
mismatch, duplicated/missing protocol data, bounds, payment/auth/429,
malformed/oversize response, generic vs true range errors, pacing, and
near-dense admission refusal. Tests never use real provider credentials.

A local 99-call guarded-transport fixture, 40 V2 and 40 V3 swaps, 40
independent bulk blocks, 80 receipts, 120 logs and both selected receipt
checks retained **172,174,251 raw bytes** beyond the old 128MiB cap,
207,325 compressed frame bytes, 31,264 frame journal bytes and 112,981
transport journal bytes. Mock write/read RSS 152,916/273,176 KiB,
index scratch 4,649,480 bytes. Estimated test ledger 6,155 Infura
credits, 840 billing/20,045 throughput Alchemy CU. Canonical event hash
`49e42c889b995acc9519d1527d677a0e91e3a0cba60edc510ab067e6477bbca7`,
pool `8aa01757a732bb04451a21c487604aa51b2612a4e46e2e35e327c8ca9051d79c`,
coverage `25ff6fbcafb91299f1d5ca83ca9c60a35aeb860535f212274c167c4be274e58b`
match in separate acquisition/replay. Artificial repetitive log bytes
are deliberately compressible; this is a memory/semantic stress check
rather than a prediction of real disk compression or provider volume.
Actual E3 archive compression measurements remain the basis of the cap.

A second near-cap 499-call mock HTTP acquisition and separate offline
replay processed **1,012,021,447 raw bytes**, 1,198,028 compressed frame
bytes, 158,667 frame journal bytes and 578,690 transport journal bytes.
It validated 240 V2 + 240 V3 swaps, 240 independent bulk blocks, 480
receipts, 720 logs, all 480 matched swaps and both selected receipts.
Estimated mock ledger 22,155 Infura credits, 4,840 billing and 120,045
throughput Alchemy CU. Peak write/read RSS 167,000/298,008 KiB; index
scratch 6,582,792 bytes; elapsed write/read 64,173/76,006 ms. Event digest
`9922de7f961b400daf204e8c4ccf9a6d2123cd4871827a4927a96667d0b1d36a`,
same pool/coverage hashes as the smaller benchmark. This is actual
mocked streaming HTTP, not a live provider measurement.

The original 1,000-block E3 budget forecast of 1,756 requests was an
interim admission estimate, not proof of final fit. Larger real data
may still hit storage, request, credit, wall or semantic caps. No new
provider call, live capture, workflow registration, deployment or merge.
Only separate review/approval and new exact-SHA manual workflow
registration could authorize a later E4c run.

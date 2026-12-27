# E3 workflow registration candidate — no capture executed

Reviewed source baseline PR #83 d957203ba86f55ade3807dba22d33b45c81e5638;
workflow blob SHA256
f3aa83be6ec48a1baf981de0d11b280ce93c721d89b75d4a41a82c54f3df43ec.
The guarded real transport code and all prior evidence remain unchanged.
The exact YAML must be registered by a distinct reviewed PR on main;
never merge #83 just to register a dispatch. Registration alone does
not approve live acquisition. Owner approval of the exact current
#83 head plus free-only/no paid-overage attestation is required
separately for one manual run. No automatic launch on pushes/PR/main,
no workflow attempt reruns, no retry/fallback, no live resume.

## Workflow structure

- Manual-only workflow_dispatch, fixed branch
  docs/bd-00-reference-architecture, exact requested SHA matching
  GitHub event SHA, first workflow attempt only, explicit free tier
  confirmation. Job condition and shell guards reject main, push/PR,
  wrong SHA, absent attestation or rerun before secrets. Read-only
  contents and actions metadata, checkout exact SHA and no persisted write credentials,
  serialized shared provider quota group. A read-only GitHub run-list guard
  requires current dispatch to exist and rejects any earlier dispatch on the
  same workflow and SHA before provider secrets. Missing/unavailable history
  stops, not retries. Six mock run-list cases and sixteen shell guards pass.
- Offline fixture job (15 minutes) first verifies 74 E0/E2/E3 tests;
  global fetch explicitly forbidden and no provider secrets present.
- Capture job total timeout 210 minutes; the single capture step
  timeout 125 minutes, driver actual capture wall max 100 minutes.
  This leaves time for verification, separate offline processes
  and artifact upload; outer timeout is a fail-closed safety margin,
  not additional live-call authorization. Provider credentials are
  exposed only to this one capture step. Other steps have no secrets.
- Scope unchanged: Ethereum chain1, 20,000,000–20,000,999.
  2,000 cumulative attempted logical calls/maximum HTTP envelopes,
  510,000 estimated Infura credits, 40,000 Alchemy billing and
  1,000,000 throughput CU, 16MiB streamed response, 128MiB total
  captured sanitized result, 30s/request; $0 paid, actual billing
  independently unverified. Both free plans must have sufficient
  unused quota and no overages; account-wide concurrent usage may
  still cause a fail-closed rate-limit stop.
- Reserve 813 known mandatory requests up front from archived
  411 primary header/384 independent bulk receipt lower bounds
  and 10 root log queries; 1,187 remaining before newly known
  volume/splits. Nominal known lower-bound estimates 35,675
  Infura credits / 7,740 Alchemy billing and 192,065 throughput CU.
  Dense full 1,000-header/1,000-receipt scenario 2,018 calls before
  splits remains infeasible under the cap. Actual remaining volume
  is unknown. Known admission is roughly 24 minutes of minimum
  response-anchored spacing alone; upper cap ~50–67 minutes plus
  latency, limited by the 100-minute driver wall. No guarantee
  complete capture fits logical, byte, time or provider limits.
- Validate exact captured source SHA, plan SHA and scope, actual
  guarded-network (not mock) evidence mode, captureComplete=true,
  free attestation, costs and logical/issued ledger coherence, no
  claim of original/repeated-live or capture acceptance. For a
  caught failure, the driver preserves sanitized partial receipt;
  shell adds only numeric exit status, source SHA, run ID and
  manifest-presence flag. Process cancellation/timeout can leave
  no full artifact, which is blocked/unknown—not success.
- Replay exact immutable captured file separately in clean-1,
  clean-2, interrupted (must exit **10**, durable nonempty bound
  checkpoint checked), resume, finalize processes. Explicit
  no-fetch preload for every replay step; no provider secret
  exposure, no live collection replay. Compare all three full
  summaries and canonical event/pool/coverage digests; both
  protocol counts nonempty, overall counts exact, final source
  manifest and actual issuance ledger bound. Final requires
  offlineReplayVerified=true, offlineReplayFromSingleCapture=true,
  reviewRequired=true, independentLiveMultiReplayVerified=false,
  originalFullProofAccepted=false, originalStageAccepted=false,
  liveCaptureAccepted=false. An apparently green workflow is
  only a candidate for independent artifact audit and owner review.
- Always checksum every available explicitly named sanitized JSON
  file and verify SHA256 manifest; artifact upload includes only
  these files and checksum. No environment, raw response, temp,
  arbitrarily selected or credential files. If no capture evidence
  was created, save fixed unavailable diagnostic only. Full capture
  file may include public on-chain hashes/addresses/receipt logs;
  raw provider bodies and error text remain forbidden.

Existing independent multi-replay full and stage proofs remain
BLOCKED. No live run or new production collector work authorized by
this registration. Exact prior source, archived E1/group diagnostics,
frozen PEPE research and runtime remain unchanged.

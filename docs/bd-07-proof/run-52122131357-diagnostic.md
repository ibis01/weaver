# BD-07 first bounded live attempt — failure receipt

- Approved source: `ad108e292d7d3750e98ad6def2a7cdcebe185d39`.
- GitHub Actions [run 52122131357](https://github.com/ibis01/weaver/actions/runs/52122131357), run number 27.
- Original diagnostic ZIP SHA-256:
  `e6efbb276547cf78a3aab8273962cd58cd3ce9873be752fd24963bfe1dddedad`.
  The original artifact has been preserved separately, not modified.
- Artifact members: `budget-state-total.json`, `budget-state-clean-1.json`,
  `telemetry-clean-1.jsonl`. No completed clean replay, checkpoint,
  independent cross-check or dataset manifest.
- Budget state: 2,000 requests, 1,994 failures. All 1,994 logged failures
  were `eth_getLogs`; six were classified RANGE_OVER_LIMIT (requests 3–6,
  9, 12), then 1,988 consecutive MALFORMED_RESPONSE failures (requests
  13–2000). No completed BD-07 proof and no economic-buyer inference.

## Source-level root cause

The prior RPC function attempted JSON parsing before inspecting HTTP status,
then used a broad message regex ("limit|range|too many") for range errors.
The prior adaptive log fetch recursively bisected on **all** faults, including
malformed responses and provider failures, until the global request counter
refused further calls at its fixed ceiling. An outage or throttling response
therefore appeared to justify smaller-range calls repeatedly.

The old artifact logs error labels, method, request number and elapsed time,
but not HTTP status, RPC error code or response type. It does **not** establish
the underlying provider's HTTP status, whether it returned HTML, or the
reason for the six initially classified range errors. These are hypotheses,
not observed facts.

## Offline repair

- Inspect HTTP status before body parsing; HTTP 429, transient gateway
  failures, network errors and non-JSON bodies remain provider/malformed
  failures, not range limits. Partial responses are not accepted; redirects
  are refused and network calls are time-bounded.
- Require JSON-RPC 2.0 object, matching ID, exactly one error/result field,
  structured error and method-appropriate result. Logs must bind to their
  requested address, topic and block range with structurally valid fields.
- Split only specifically identified JSON-RPC log interval or log-result caps.
  Generic limits and request-rate errors never justify bisection. Non-range
  transient/malformed faults receive at most one retry; consecutive failure
  opens a per-endpoint circuit for that run. Long Retry-After refuses retry.
- Unknown coverage is not zero and does not move the durable cursor. Failed
  runs write a distinct failure receipt (not a successful dataset/checkpoint).
  The original 2,000 cumulative request ceiling and fixed chain, providers,
  factories, interval and quote allowlist remain unchanged.
- Offline fixtures simulate the exact observed request-number pattern through
  request 12, then a non-JSON response hypothesis. The new harness stops after
  requests 13 and 14 rather than issuing calls through 2000. Other fixtures
  cover HTML 429/503, generic limits, malformed envelope/response, one
  successful retry, genuine range bisection, complete clean/recovery digests,
  checkpoint refusal and the hard budget. These are mock executions, not
  new historical mainnet results.

No second live attempt was authorized or executed. Before any new dispatch,
require completed CI on the new exact reviewed SHA and fresh explicit owner
approval. Never merge the proof PR merely to obtain a workflow entry point;
the separately reviewed read-only registration workflow is already on main.

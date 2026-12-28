# BD-07 second approved bounded live attempt — failure receipt

- Source: `0fd63d7a313b44fd0504ad10173bdd16df38f569`.
- [GitHub Actions run 52125476451](https://github.com/ibis01/weaver/actions/runs/52125476451),
  number 29. Fixtures passed; clean replay 1 failed; diagnostics uploaded.
- Original [artifact 17983025369](https://github.com/ibis01/weaver/actions/runs/52125476451/artifacts/17983025369),
  ZIP size 1,368 bytes. SHA-256:
  `27bcc7291a566e718cd7f0a413ea9b830e61ec909a6d7ce052febb7bfd36e46a`
  (GitHub artifact metadata corroborates the preserved archive digest).
- 13 cumulative requests, seven failures; six actual HTTP 200 JSON-RPC
  -32047 range-limit errors, then primary Cloudflare HTTP 429 at request 13.
  The repaired per-endpoint circuit opened. Unknown coverage remained; no
  completed clean replay, independent cross-check or dataset manifest.
- No evidence of economic buyers or passed historical acquisition.

The second failure shows that the prior offline circuit-breaker repair
prevented the 2,000-call exhaustion observed in
[run 52122131357](run-52122131357-diagnostic.md). Unlike the first run's
limited telemetry, HTTP and RPC error codes are available for the second.
Do not retroactively attribute the first run's malformed responses to HTTP 429.

Further full-proof runs against the existing provider configuration are on
hold. Proposed alternative providers are documented separately as
[provider amendment v1](provider-amendment-v1.md), capability-only. The
original fixed configuration remains byte-identical; this document is not
evidence that either proposed provider can deliver the historical dataset.
No further live calls are authorized by the failed run or this receipt.

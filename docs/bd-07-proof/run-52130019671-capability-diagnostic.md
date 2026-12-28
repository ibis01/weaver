# Provider capability v1 first approved live attempt — pacing failure

- Reviewed source: `32c7af787483a172ef238367e745c339f7b36467`.
- [GitHub Actions run 52130019671](https://github.com/ibis01/weaver/actions/runs/52130019671),
  capability run number 1; execute-step failure and diagnostic upload success.
- Original [sanitized artifact 17983819799](https://github.com/ibis01/weaver/actions/runs/52130019671/artifacts/17983819799),
  ZIP size 1,141 bytes; SHA-256
  `1de0c12f99269368a7e6b68b734e44b3285c1093bf7c42b9adff90198746dd8f`.
  Github artifact metadata confirms the digest; original ZIP preserved separately.
- Five actual attempted and verified HTTP 200 calls (Infura three,
  PublicNode two); estimated Infura credits 165. Both chain IDs 1 and both
  finalized heads matched block 26,722,479 and hash. Primary historical
  block 20,000,000 header was read. No second historical header, historical
  log query, receipt or capability acceptance was completed.
- Receipt failed closed with `PACING_FAILED`. There is no evidence of a
  provider rejection in these five requests. No secret values or raw URLs
  appeared in the sanitized receipt. Actual billing was not independently
  verified. Full BD-07 proof remains failed/not accepted.

## Source-level defect and offline repair

The old code rounded the remaining wait up, slept once, then demanded the
monotonic clock already show the full 1,500 ms minimum. A timer can wake
fractionally early and still be functioning normally. The live sanitized
artifact does not record detailed monotonic timestamps, so the exact
amount of live timing jitter is unknown; the single-sleep defect is
reproduced by offline timing fixtures.

The corrected pacing code waits against the same monotonic deadline,
rechecking the remaining duration and sleeping conservatively (ceiling
plus one millisecond) until at least 1,500 ms has elapsed. It anchors the
next deadline after receiving the preceding response, which is stricter
than start-to-start pacing. It allows at most eight sleeps for a deadline;
a stalled, backwards, invalid clock or repeatedly early callback fails
closed. No minimum interval reduction or extra RPC retry is permitted.
Telemetry records the conservative elapsed-millisecond lower bound for
issued requests and explicitly distinguishes an unissued pacing failure
from a provider response. Offline fixtures include early wake immediately
before the sixth request, fractional jitter, delayed and nonprogressing
timers, and a real-clock test with a deliberately early timer and mocked
RPC.

The original full-proof configuration and capability amendment v1
parameters are unchanged (ten requests hard ceiling, zero paid budget,
same HTTPS allowlist, exact-SHA authorization, no retry/fallback).
No second capability attempt was authorized or executed by this repair.
After exact-head CI, any additional capability probe requires explicit
fresh owner approval of the new reviewed SHA and free-plan confirmation.

## Separate CI test-runner isolation correction

Both attempts of the exact pacing-repair CI run
[52131072197](https://github.com/ibis01/weaver/actions/runs/52131072197)
on `b77e38f5845441b84273885b83087729d6958bc4` passed all 74 Node
BD-07 fixtures but the legacy Mocha Gem Agent full-scan test timed out
at two seconds, followed by a cache test's mismatched count (7 vs 1).
Local full unit/integration/security passed. The capability fixture file
had independently launched Node's test runner while loaded by Mocha.
The isolation correction registers the same 40 capability tests with
the active runner: Mocha in root BDD tests, Node in the dedicated
standalone workflow. This avoids starting a parallel capability test
suite alongside the legacy Mocha integration suite; it changes no
assertion, production code, legacy test, workflow, provider, or budget.
The real-clock mocked test alone has a bounded 10-second Mocha
test timeout, not a relaxed 1,500 ms spacing requirement.

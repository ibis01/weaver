# SC-W02 — bounded browser provider admission and cancellation

**Source-review baseline:** main `15454fa09af64f5808317e86361d230231e93154`
(provider-fetch source blob `41dd58063dfa0ff2da7bf3ec25aeb4356dea5aca`,
identical to the reviewed SC-W01 follow-up reproduction). No Worker, live
provider, data, scoring, frozen research, wallet, deployment, or paid scope.
This correction is not a production capacity measurement or a release gate.

## Observed boundary before repair

On the real existing browser provider helper, run in a local VM with global
network disabled, hold 100 fictional calls behind a controllable response.
Four entered mock transport, **96 requests were waiting without an explicit
pending bound**. The active cap was intact. The public API did not accept
caller cancellation: aborting 20 waiting callers' proposed signals prevented
none of those 20 mock provider attempts. All 100 later completed, peak active
4. The previous API never promised cancellation; this establishes the
missing reliability contract rather than misreporting an existing guarantee.

## Corrective contract

* Hard active concurrency ceiling 4/origin; a caller can request a lower
  ceiling. FIFO admission respects the lower cap of any active lease, so a
  later caller with a larger cap cannot leapfrog the first waiter.
* Hard pending ceiling 128/origin, 512 total; a caller can request a lower
  per-origin waiting limit, including zero. Immediate overflow is
  `unavailable`, zero attempts. Do not convert it into provider-confirmed
  empty data.
* Default queue wait deadline 30 seconds (configurable up to 60s); default
  end-to-end deadline 60 seconds (configurable up to 120s). These cover waiting,
  transport, response reading and retry delay. The existing per-attempt
  timeout and attempt-budget behavior remain, bounded by the overall deadline.
* Optional standard caller AbortSignal. Pre-aborted or cancelled queued calls
  settle without issuing a provider attempt. Active cancellation signals the
  transport; retry wait is interruptible. The underlying helper enables caller
  cancellation; no route-specific cancellation wiring is claimed here.
* Even a noncooperative injected transport or body reader cannot cause
  overlapping retries: the caller settles unavailable, and the existing
  semaphore lease remains held until the outstanding I/O promise settles.
  A timed-out cooperative transport can retry after its previous attempt
  settles. Do not launch replacements or fabricate provider measurements.
* Queue-wait gauge and refusal/cancellation/deadline counters distinguish
  local admission outcomes from actual provider attempts. Existing
  `ok`, `confirmed-empty`, `invalid`, `unavailable` kinds stay stable.
  Guard and schema behavior, deterministic retry/backoff, and source
  observation times remain unchanged. Pending entries, timers and listeners
  are cleaned when settled. Queue snapshot reports only counts.

Current callers inherit bounded waiting and end-to-end deadlines without
new provider integrations. Cancellation is a separate optional API available
to future caller wiring; the change deliberately does not edit discovery
scoring, Shield risk, app routes, Worker, or source freshness policy.
No global cross-origin active or distributed quota guarantee is implied.
SC-W01's public-cache, eventual-KV quota and cache-publication gaps remain
separate; the Worker hold is preserved.

## Offline proof

Run the committed source regression suites using injected responses only:

    npx mocha --require test/setup.js --ui bdd \
      test/unit/wp02-provider-fetch.test.js \
      test/unit/sc-w02-provider-queue.test.js \
      test/unit/sc-w01-offline.test.js

No configured deployment, real market data, blockchain RPC, credentials,
load against a live service or external provider integration was used.
On the fixed source, the 200-request fictional one-origin burst admits 4 active
and 128 waiting, rejects the remaining 68 without provider attempts, cancels
20 queued calls before transport, and completes 112 synthetic answers.
Peak active is exactly 4, all pending entries drain, and 88 refusals are
unavailable with null value (not confirmed-empty). A separate five-origin
660-request fixture reaches the 512 total pending cap (20 active); 128
overflow requests never reach transport. Mixed caps/FIFO, immediate-admission
abort, pre-abort, queued deadlines, zero waiting limit, cancellation during
body/backoff/active transport, retry-after deadline, noncooperative timeout,
cooperative retry, listener cleanup and metrics are adversarially exercised.

The original provider-fetch regression tests and SC-W01 baseline test are
unchanged. No production benchmark or predictive-validation status has been
promoted. Both source-generated dist bundles are included so the reviewed
browser source and published artifacts cannot drift.

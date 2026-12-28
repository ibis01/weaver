# Original 10,000-block proof blocked by mathematical admission gate

[Approved full-proof run 52144713072](https://github.com/ibis01/weaver/actions/runs/52144713072)
executed exact source `85770ea68a4813b7e2acf1d5da50eec876ab1c55`, fixed
Ethereum blocks 20,000,000–20,009,999, Infura primary/Alchemy independent
receipt crosscheck, cumulative hard cap 2,000 requests.

The [preserved complete sanitized diagnostics ZIP](full-proof-evidence/run-52144713072/diagnostics.zip)
is the independently downloaded 1,835-byte artifact 17990476046, with
matching SHA-256 `69f00a79ccb12c5b43318af129dea3a32c07546b6ffc7ecb1a3dd833abdd32c9`.
Byte-identical extracted [admission](full-proof-evidence/run-52144713072/budget-admission-latest.json)
and [failure](full-proof-evidence/run-52144713072/failure-clean-1.json)
receipts are also preserved.

## What actually occurred

- Offline fixture job passed. Four Infura calls (chain ID, finalized
  header, V2 factory logs and V3 factory logs) returned verified HTTP
  200, zero failed RPC attempts. No Alchemy request was issued.
- Discovered **605 unique pools and 593 distinct creation blocks**.
  Zero swap transactions were observed **because no swap scan ran**;
  actual swap volume remains unknown.
- Exact optimistic lower bound for the existing scanner:
  `20 + 3 × (605 + 0 + 593) = 3,614` requests, already 1,614 beyond the
  frozen 2,000 ceiling before swaps/receipts/splits/retries.
- The admission gate stopped clean replay 1 with
  `BUDGET_ADMISSION_BLOCKED`. Estimated 595 Infura credits, zero Alchemy
  CUs. Free-plan owner confirmation applied; account billing remains
  independently unverified.
- Coverage is explicitly UNKNOWN for the entire original interval.
  Clean replays, interruption exit 10, durable resume, equality
  digests, nonempty swap evidence and independent crosscheck receipts
  were not executed. No collector or predictive validation established.

**Verdict: ORIGINAL FULL PROOF BLOCKED.** This failed receipt is not
provider failure, does not weaken the capability v2 success, and must
not be overwritten. Repeating the same scanner with the same budget
cannot pass; any changed design/scope needs new preregistration and
separate approval.

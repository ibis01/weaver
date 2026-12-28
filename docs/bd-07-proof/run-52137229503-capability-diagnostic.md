# BD-07 v1 capability diagnostic: non-object crosscheck receipt

- Approved source: `03059be82c8fbc8f337394c81626b311c948ccb7`.
- [Workflow run 52137229503](https://github.com/ibis01/weaver/actions/runs/52137229503)
- Artifact 17987496354 ZIP SHA-256:
  `554deb018e329213e5193f58417310e8e166283836081ef8f18389245fd1fb05`.
- Ten HTTP 200 requests (five each provider), monotonic spacing 1501–1502 ms.
- Both providers matched finalized and historical headers; block 20,000,000
  produced 36 WETH logs and digest
  `67db9827116f95b7fc90d2967be1f0254a2da4714bef73ca49ed1511d95a15ca`.
- Infura's selected transaction receipt validated. PublicNode call 10 returned
  a non-object result: all seven fixed identity predicates including object
  shape are false. The result type is not further known; do not claim it
  was null or a particular malformed response. No raw provider payload is
  recorded.

**V1 verdict: BLOCKED.** Do not weaken the receipt predicate or count matching
logs alone as capability acceptance. Preserve this diagnostic and the earlier
failed receipts. V2 is a distinct proposed provider-pair alternative; it does
not amend the original frozen proof.

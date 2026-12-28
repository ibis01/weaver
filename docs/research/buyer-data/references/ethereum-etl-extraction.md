
# BD-00R — Ethereum ETL Extraction Study

Ethereum ETL is organized around jobs, domain models, exporters and progress reporting. Relevant source files include:

- ethereumetl/jobs/export_blocks_job.py
- ethereumetl/jobs/export_receipts_job.py
- ethereumetl/mappers/receipt_log_mapper.py
- ethereumetl/progress_logger.py
- tests/ethereumetl/job/test_export_blocks_job.py
- tests/ethereumetl/job/test_export_receipts_job.py

## Weaver decisions

### Range-oriented extraction

Make the block range the unit of work:

range -> logs -> unique transaction hashes -> receipts -> decoded events

### Receipt reuse

For each collection pass, fetch at most one canonical receipt per transaction hash and reuse it across decoders. Do not fetch a receipt separately for each event.

### Header caching

Cache number, hash, parentHash and timestamp for blocks already touched by the range. Headers are evidence for ordering and reorg checks.

### Adaptive range size

Increase the window only when responses are comfortably below observed provider limits. Halve the range on timeout, 429, 5xx or range-too-large responses. Provider limits are operational observations, not protocol rules.

### Durable progress

Write the checkpoint only after the complete range and all event rows are durably stored. A failed subrange must remain visible in the coverage manifest.

### Parallelism

Parallelize independent historical ranges only under the explicit free-provider request budget. Never allow out-of-order completion to advance a single sequential cursor over unresolved ranges.

## Acceptance tests

1. Ten contiguous ranges and one equivalent large range produce identical canonical events.
2. Forced provider failure freezes the cursor before the failed range.
3. Retry produces byte-identical canonical rows.
4. Receipt request count equals unique transaction count.
5. Reorg simulation never leaves the checkpoint on an unknown canonical parent.

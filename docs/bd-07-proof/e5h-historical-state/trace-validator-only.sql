-- E5h validator-only SQL, supersedes the nonexecuted flat-column draft
-- in the immutable E5h state plan. Do not Run without separate approval.
SELECT
  block_timestamp,
  block_number,
  block_hash,
  transaction_hash,
  transaction_index,
  trace_address,
  subtrace_count,
  trace_type,
  action.from_address AS from_address,
  action.to_address AS to_address,
  action.call_type AS call_type,
  action.value_lossless AS value_wei,
  action.input AS input,
  action.gas AS gas,
  action.init AS init,
  action.refund_address AS refund_address,
  action.refund_balance_lossless AS refund_wei,
  action.self_destructed_address AS self_destructed_address,
  result.gas_used AS gas_used,
  result.output AS output,
  result.address AS created_address,
  result.code AS created_code,
  error
FROM `bigquery-public-data.goog_blockchain_ethereum_mainnet_us.traces`
WHERE block_timestamp >= TIMESTAMP '2024-06-01 00:00:00+00'
  AND block_timestamp < TIMESTAMP '2024-06-02 00:00:00+00'
  AND transaction_hash = '0xf29757a348b7be658717a899f5a3abf77fbcd4907d3d9f5ef79c94695703941c'
  AND block_number = 20000138
  AND block_timestamp = TIMESTAMP '2024-06-01 23:04:35+00';

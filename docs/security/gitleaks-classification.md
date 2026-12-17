# Gitleaks Historical Findings — Classification Register (S4)

Status: current record of WP-01S-F task S4. The full per-finding register
(200 rows: file, line, introducing commit, value shape, category — metadata
only, no values) ships with the delivery evidence package alongside this
document; matched values were inspected locally and are deliberately NOT
published in any committed material.

## Scan record

| Field | Value |
| --- | --- |
| Tool | gitleaks 8.30.1 (binary release), repo config `.gitleaks.toml` |
| Scope | full history — 1,550 commits, ~385.8 MB scanned |
| Findings | 200 (unchanged from the WP-01S count; history grew between scans, same finding class re-counted) |
| Rules fired | `generic-api-key` — 200/200 (no other rule fired) |
| Distinct files | 22 · Distinct introducing commits | 25 |

The repository allowlist (`.gitleaks.toml`) contains exactly three
regex entries pinned to specific well-known public ERC-20 contract
addresses (USDT, USDC, UNI). No new allowlist entries were added by
WP-01S-F, and no broad allowlisting (path-based, rule-wide, or
regex-prefix) was introduced.

## Classification (all 200 findings)

| Classification | Count | Basis of verification |
| --- | --- | --- |
| **Public blockchain addresses** (40-hex EVM `0x…` identifiers) | 192 | Every flagged value matches `^0x[0-9a-fA-F]{40}$`. These are Ethereum wallet/contract addresses studied by the attribution research artifacts (wallet pools, watchlists, buyer audit records) — public on-chain identifiers, publishable by nature, not secrets. Verified by value-shape inspection of the full-history report and by reading the surrounding JSON structure at HEAD (`target_token`, watchlist address arrays, audit-record address fields). |
| **Client storage key names** (localStorage namespace literals) | 8 | Six findings in `dist/bundle.js` (lines ~29446–37266) are minified copies of the same two literals found in `js/features/smart-radar-auto.js:30` (`SIGNALS_KEY`) and `js/features/journal.js:12` (`JOURNAL_KEY`). Both are localStorage key names for client-side persistence — configuration identifiers, not credentials. Verified by reading the source lines and matching every bundle occurrence to the same literals. |
| Transaction hashes (64-hex) | 0 | No 64-hex value appears in the current full-history findings. |
| Test-fixture credentials | 0 | The three `cf-worker/test/meme-alert.test.js` findings are blockchain addresses used as test fixtures (public identifiers), not fixture credentials. |
| Genuine credentials | 0 | No finding has credential-like shape (no JWT/base64/`sk-`/high-entropy non-hex token). |
| Unresolved | 0 | — |

**Conclusion: no genuine credential is present in the 200 historical
findings. No rotation is required. No allowlist change is proposed in
this wave** (the task explicitly forbids broad allowlisting; the three
existing specific address entries remain the only suppressions).

## Per-file breakdown

| File | Findings | Classification |
| --- | --- | --- |
| `data/wallet-pool-control-2-v1.json` | 50 | public blockchain address |
| `data/wallet-pool-control-v1.json` | 30 | public blockchain address |
| `data/wallet-pool-gold-standard-v2.json` | 21 | public blockchain address |
| `data/wallet-pool-gold-standard-v2-candidates.json` | 20 | public blockchain address |
| `data/wallet-pool-gold-standard-v2-provisional.json` | 20 | public blockchain address |
| `data/eth-watchlist.json` | 19 | public blockchain address |
| `data/wallet-pool-gold-standard-v1.json` | 6 | public blockchain address |
| `dist/bundle.js` | 6 | client storage key name (minified copies) |
| `data/audit-records/pepe-buyer-audit-v5.jsonl` | 4 | public blockchain address |
| `cf-worker/test/meme-alert.test.js` | 3 | public blockchain address (test fixture) |
| `docs/audits/stage1-verification-2026-10-12.json` | 3 | public blockchain address |
| `docs/designs/pepe-buyer-attribution-v1..v1.5.md` (6 files) | 12 | public blockchain address |
| `scripts/oneoff/attribute-net-holders-v1.js` | 2 | public blockchain address |
| `pepe-buyers-candidates.json`, `pepe-buyers-final-v4.json` | 2 | public blockchain address |
| `js/features/smart-radar-auto.js` | 1 | client storage key name |
| `js/features/journal.js` | 1 | client storage key name |

## Method and limitations

- Machine-readable register: `docs/security/evidence/gitleaks-full-history-classification.json`
  — all 200 findings individually classified (id, rule, file, line,
  introducing commit, value shape, context tags, classification), with no
  matched values included; changeset re-scan receipt:
  `docs/security/evidence/gitleaks-changeset-scan.json`.
- Values were read ONLY inside the analysis environment, never printed,
  committed, or exported; the committed register contains file, line,
  introducing commit, value-shape and category metadata only.
- Classification is by value shape (strict `^0x[0-9a-f]{40}$` for the
  address class) plus source-context verification at HEAD — the same
  approach as WP-01S, now covering 200 findings and additionally
  resolving the eight non-hex findings that were unclassified until now.
- The classification is operator-verifiable from the register
  (file/line/commit metadata) but has not been independently confirmed
  by a secret-scanning authority; this limitation is carried in
  `docs/status-ledger.yml`.
- A future change may propose a narrowly-scoped allowlist entry for the
  two localStorage key literals (exact literal match, two files) as a
  separate reviewable change; none is included here.

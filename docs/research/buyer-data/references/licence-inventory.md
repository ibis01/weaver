
# BD-00R — Licence Inventory

| Repository | Pinned study commit | License | Weaver posture |
|---|---|---|---|
| ponder-sh/template-uniswap-v3 | c6c9265a92132339fef549d677cc2cc32abc5966 | Template LICENSE not exposed by connector; underlying Ponder MIT | Study architecture only; verify template-specific license before code reuse. |
| blockchain-etl/ethereum-etl | 909650d64176fd26a0920fda8884ffc7e8307822 | MIT | Concepts are compatible; any future code reuse must retain required notices. |
| Uniswap/v2-subgraph | 4c8bd62 study snapshot | GPL-3.0 | Protocol semantics only; no code copying. |
| Uniswap/v3-subgraph | c6b7818 study snapshot | GPL-3.0 | Protocol semantics only; no code copying. |
| duneanalytics/spellbook | 429ae312462f8a62733ecf9c0a17aefefd5b4fce | BUSL-1.1 | Study only; no runtime dependency and no copied SQL/macros. |
| wevm/viem | a4acd633f00fe1985c4a362469029bb7feac20a9 | MIT | Preferred narrow dependency candidate if benchmarked. |
| ethereum/execution-apis | 074c220c6a19b89f5c75642c23a44e036c35a60c | CC0-1.0 | Protocol specification reference. |
| Uniswap/v2-core | 6a9e7c97860676e0992f22a49665760444c1cdf5 | GPL-3.0 | Event/interface semantics only. |
| Uniswap/v3-core | 5ea68a77cb541c6b3812df783be71ba8c081e25f | BUSL-1.1 with file-level exceptions | Interface semantics only; check file-level license before any reuse. |
| Uniswap/universal-router | 9df87d08054fe3e73e4096efaeb42a848020c694 | GPL-3.0-or-later | Decode documented command semantics independently. |

## Compliance rules

1. Studying architecture is not a license grant.
2. Translating code into TypeScript does not remove copyright or license obligations.
3. Prefer independent implementation from protocol specifications and observed behavior.
4. Pin every future dependency and record its license.
5. Frozen PEPE evidence is outside this workstream and remains untouched.

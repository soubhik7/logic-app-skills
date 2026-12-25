<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Traceability & Testing - decision tables

## TST-DT-matrix - Minimum scenario matrix

| id | scenario | expected |
|---|---|---|
| T1 | Happy path | delivered, message completed (A) / Response 200 (B), success log, run Succeeded |
| T2 | Each decision false-branch | defined disposition |
| T3 | Missing/empty mandatory field | non-recoverable: Complete + Error log + Failed 400 (A) / Response 400/422 (B) |
| T4 | Downstream 4xx (400) | non-recoverable path |
| T5 | Downstream 5xx / timeout | retries, then Dead-letter + Error log + Failed (A) / Response 500/502 (B) |
| T6 | Transform failure (bad data) | non-recoverable |
| T7 | Logger failure | business flow still completes |
| T8 | Duplicate message / re-run | per idempotency rule |
| T9 | Large/maximal payload | within limits |
| T10 | Each loop: empty array, 1 item, many, one item failing; paging limit reached | per partial-failure policy |
| T11 | Each parallel branch / child workflow failing | error reported, other branch outcome defined (B: 502 with errors) |

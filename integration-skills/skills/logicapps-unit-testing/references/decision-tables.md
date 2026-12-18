<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Unit Testing (workflow unit tests with mocks, map tests, test cases) - decision tables

## UT-DT-matrix - Minimum test-case matrix per workflow

| id | scenario | mock | expected |
|---|---|---|---|
| U1 | Happy path | trigger valid sample; all actions Succeeded | workflow Succeeded; success logger call ran; delivery action ran once |
| U2 | Each Condition/Switch false or default branch | trigger/action output that selects the branch | the defined disposition (skip, route, respond); other branch actions Skipped |
| U3 | Missing or empty mandatory field | trigger without the field | non-recoverable path: error logged, Terminate/Response 400 per design |
| U4 | Downstream 4xx | delivery action Failed, statusCode 400 | non-recoverable path, no retry-only handling |
| U5 | Downstream 5xx / timeout | delivery action Failed, statusCode 500 (or 504) | Catch scope runs; error logged; run Failed (A) / Response 500-502 (B) |
| U6 | Transform failure | transform action Failed | Catch scope runs; non-recoverable per design |
| U7 | Logger failure | logger call Failed | business flow outcome unchanged unless the design says otherwise |
| U8 | Loop / batch (only if present) | 0, 1 and N items; one item Failed | per-item handling matches the design (continue / stop) |
| M1 | Map happy path | mapping-spec sample | output equals expected file for every mapped field |
| M2 | Map optional / empty / missing source fields | sample with the field absent or empty | default or empty value per mapping spec, no exception |
| M3 | Map multiplicity | 1 and several repeating items | item count and order preserved, totals correct |
| M4 | Map special characters and numbers | XML/JSON reserved characters, decimals, negative amounts, dates | escaping, number and date formats per mapping spec |

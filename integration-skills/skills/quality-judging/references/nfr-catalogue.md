# NFR catalogue (shared ids)

Every NFR eval, verifier check and judge criterion uses these ids. Add a row here (Skill Change Proposal) before using a new id.

| Id | Requirement | Check | Where it is checked |
|---|---|---|---|
| REL-01 | Peek-lock trigger: Complete or Dead-letter on every path (success, Catch, filtered-out) | static | validate-logicapp.ps1, verifier, llm-judge ERR |
| REL-02 | Service Bus lock duration > worst-case run time (incl. retries) | static | Bicep `lockDuration` vs host.json / workflow timeouts |
| REL-03 | Idempotent on redelivery: duplicate detection on the entity, or an id check in Cosmos / the target | static + sandbox | Bicep `requiresDuplicateDetection`, workflow check, L4 duplicate-send test |
| SEC-01 | No secrets in code; Key Vault references; managed identity for Azure resources | secret scan, PSRule | guard hook, validate-logicapp.ps1, PSRule for Azure |
| SEC-02 | APIM: authentication on every operation, rate limit, request size limit (or inherited via `<base />`) | policy lint | validate-on-write hook (apim/**/*.xml), apim-policies skill |
| PERF-01 | Trigger concurrency, splitOn and Foreach parallelism within the downstream limits in the LLD | static | triggers / loops rules, verifier |
| PERF-02 | Cosmos partition key matches the main query; RU estimate for LLD volumes | judge + script | llm-judge, cosmos skills (planned) |
| OBS-01 | Correlation id end to end; Received / Delivered / Error events through the standard logger | static + sandbox | standards-logging rules, L4 trace check |
| COST-01 | Service Bus tier, Functions plan and Cosmos RU match LLD volumes | judge | outer-judge |

Check types: **static** (files only), **policy lint** (APIM XML), **sandbox** (ephemeral resource group, L4/L5), **judge** (rubric with evidence).

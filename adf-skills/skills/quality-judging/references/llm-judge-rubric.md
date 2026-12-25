# LLM judge rubric (engineering quality)

Criterion yes/no with evidence (file and JSON path). No evidence = no. Judge the build, not the plan.

| Id | Criterion | Yes when | NFR |
|---|---|---|---|
| ERR | Error handling | every pipeline has a failure handler (dependsOn Failed) ending in a Fail activity with message and errorCode | REL-01, REL-02 |
| IDEM | Idempotency | a rerun cannot create duplicates: window or watermark driven reads and merge, delete-insert or overwrite writes | REL-03 |
| SEC | Security | no secrets in files; Key Vault references; managed identity; secure input and output where tokens are used | SEC-01, SEC-02 |
| OBS | Observability | start, success and failure audit calls with the run id as correlation id | OBS-01 |
| PERF | Limits | ForEach batchCount, Copy parallelism and trigger concurrency within documented limits and the LLD volumes | PERF-01, PERF-02 |
| NAME | Names | every name follows standards-project and traces to the LLD or an approved decision | - |
| MAINT | Maintainability | no copy of logic a shared pipeline provides; environment values are global parameters; no dead activities | - |

Calibration: the outer-loop judge must agree with human labels on at least 90% of criteria before its scores count.

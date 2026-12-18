# LLM judge rubric (engineering quality)

Answer each criterion yes/no with evidence (file:line or JSON pointer). No evidence = no. Judge the build, not the plan.

| Id | Criterion | Yes when | NFR |
|---|---|---|---|
| ERR | Error handling | every Scope has a Catch (runAfter Failed/TimedOut); peek-lock messages are completed or dead-lettered on every path; HTTP triggers answer on every path | REL-01 |
| IDEM | Idempotency | redelivery cannot create duplicates: duplicate detection, a Cosmos / store id check, or an idempotent target call | REL-03 |
| SEC | Security | no secrets or SAS URLs in code; Key Vault references; managed identity; APIM auth + rate + size limits | SEC-01, SEC-02 |
| OBS | Observability | correlation id from trigger to every downstream call and log event; Received / Delivered / Error events | OBS-01 |
| PERF | Limits | trigger concurrency, splitOn, Foreach degree within downstream limits; batch sizes in app settings | PERF-01 |
| NAME | Names | every name follows standards-project and traces to the LLD / an approved decision | - |
| MAINT | Maintainability | no copy of logic a shared workflow / asset provides; every app setting in all env files; no dead actions | - |

Calibration: the outer-loop judge must agree with the human labels in `evals/judges/calibration/` (central repo) on >= 90% of criteria before its scores count.

# NFR catalogue (shared ids)

Every judge criterion and NFR check uses these ids. Add a row here (Skill Change Proposal) before using a new id.

| Id | Requirement | Check | Where it is checked |
|---|---|---|---|
| REL-01 | Every pipeline has a failure handler that ends in a Fail activity | static | adf-validate (ERR-01, ERR-03), llm-judge ERR |
| REL-02 | External activities set timeout and retry explicitly | static | adf-validate (ACT-01) |
| REL-03 | Loads are idempotent: a rerun of a window or a failed run does not duplicate data | static + judge | adf-incremental-load, llm-judge IDEM |
| SEC-01 | No secrets in files; Key Vault references and managed identity | secret scan | security scan, adf-validate (ACT-05) |
| SEC-02 | Activities that handle tokens set secureInput and secureOutput | static | quality-security-review |
| PERF-01 | ForEach batchCount, Copy parallelism and trigger concurrency within downstream limits and documented limits | static | adf-loops, quality-performance-limits |
| PERF-02 | Copy and data flow sizing matches the volumes in the LLD | judge | llm-judge PERF |
| OBS-01 | Audit calls at start, success and failure with the run id as correlation id | static | standards-logging |
| COST-01 | Integration runtime, data flow compute and trigger frequency match the LLD volumes | judge | outer-judge |

Check types: **static** (files only), **judge** (rubric with evidence), **secret scan** (security scan of the files).

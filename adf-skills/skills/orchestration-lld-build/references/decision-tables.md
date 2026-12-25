<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Build from an LLD - decision tables

## LBO-DT-sections - How LLD sections map to the build

| lld | spec |
|---|---|
| Overview, purpose, scope | solution.id, summary, pipelines list; profile A (batch ingestion) or B (orchestrator) |
| Sources and targets, connectivity per environment | linked services and datasets; global parameters per environment (names, never secrets) |
| Schedule, event or window | trigger (adf-triggers decision table TRG-DT-choose) |
| Processing steps | activities in order; step.id = LLD step number; loops, conditions and child pipelines as the skills dictate |
| Error handling and notifications | failure handler, Fail activity and audit calls (adf-error-handling) |
| Logging and audit | audit calls per standards-logging; correlation id from the pipeline run id |
| Authentication, security, Key Vault | linked service authentication: managed identity or Key Vault reference; secrets as names only |
| Data mapping and sample payloads | Copy mapping or data flow reference; a missing mapping sheet becomes an open question, not invented fields |
| Volumes and performance | ForEach batchCount, Copy parallelism and policy timeouts (quality-performance-limits) |
| Test section | test matrix (adf-unit-testing) |
| Empty, TBD or NA sections; open topics | open questions with a proposed default; NA means no artifact |

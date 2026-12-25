<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Migration to Logic Apps Standard - decision tables

## MIG-DT-concepts - Concept mapping

| legacy | standard | skill |
|---|---|---|
| BizTalk receive port/location | trigger (Service Bus, SFTP, Request, Recurrence) | logicapps-triggers |
| Send port / adapter | connector action or Http | logicapps-actions-connector |
| Orchestration | workflow (+ child workflows) | design-decomposition |
| Scope/exception handler | Scope Try/Catch + runAfter | logicapps-error-handling |
| Map (.btm/XSLT) | XSLT in Artifacts/Maps (re-test; functoids -> XSLT/expressions) | logicapps-transforms |
| Pipeline components, disassemble/split | splitOn, Foreach, ParseJson/XML actions | logicapps-loops |
| Correlation set / convoy | session queues, correlation id, saga/aggregation | design-integration-patterns |
| Business rules engine | Switch/If, lookup tables, or Function | logicapps-conditions |
| Suspended message / MessageBox | DLQ + resubmit | platform-monitoring-operations |
| BAM / tracking | Common Logger + App Insights | standards-logging |
| Host/instance, throttling | Standard plan, concurrency settings | quality-performance-limits |
| SSIS/ADF copy job | keep in Data Factory if bulk; else Recurrence + Blob/SQL (cf. watermark sync P15) | logicapps-watermark-paging |
| Consumption Logic App | re-create in workflow.json; built-in ServiceProvider where available; secrets to Key Vault; Try/Catch/Logger | logicapps-actions-connector |
| Mule/Boomi flow | decompose into trigger -> transform -> deliver; map connectors case by case | design-decomposition |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# HLD / Architecture - decision tables

## HLDA-DT-decisions - Decision guide (record each as an ADR)

| question | default | otherwise |
|---|---|---|
| Orchestration engine | Logic Apps Standard | heavy compute/custom code -> Azure Function called from workflow (or local custom code); bulk ETL/TB data -> Data Factory; simple event reaction -> Event Grid + Function |
| Ingress | Service Bus queue, peek-lock (Profile A) | fan-out to many consumers -> topic+subscriptions; caller needs answer -> HTTP Request + Response (sync, <= 230 s); files -> SFTP/Blob trigger; time-based -> Recurrence (Profile B sync parent) |
| Delivery guarantee | at-least-once + idempotent receiver | strict once -> dedupe store (SQL/Table), design-integration-patterns |
| Large payload (> ~100 MB / > 1 MB on SB std) | claim-check via Blob | - |
| Transform | XSLT map in Artifacts/Maps | simple reshaping -> Select/Compose; JSON templates -> Liquid; complex -> Function/custom code |
| Routing | Smart Router + routing-data (Profile A) | static -> app setting |
| Logging | Common Azure Logger via APIM (Profile A mandatory) | sink named in the Design Brief (Datadog); Profile B has none yet - decide |
| Single vs many workflows | design-decomposition | - |
| Sync vs async to caller | async (202 + queue) | caller needs the result within seconds |

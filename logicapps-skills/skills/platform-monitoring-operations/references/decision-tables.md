<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Monitoring & Operations - decision tables

## MON-DT-sources - Telemetry sources

| source | use |
|---|---|
| Common Azure Logger store (via APIM) | business view: Received/Delivered/Error per business key + correlation id (Profile A) |
| Logic App run history | action-level inputs/outputs (unless secureData) |
| Application Insights / Log Analytics | technical view, alerts |
| Service Bus metrics | active/DLQ counts, oldest message age (Profile A) |

## MON-DT-alerts - Alert rules (Prod/DR page on-call, lower envs email)

| alert | signal | threshold |
|---|---|---|
| Workflow failures | failed runs count | >= 1 in 5 min (Prod), tune |
| DLQ not empty | DeadletteredMessages per queue | > 0 for 15 min |
| Backlog / lag | ActiveMessages or oldest message age | above SLA |
| Trigger not firing | no successful run in the expected window | per frequency (Profile B: sync parent Recurrence) |
| Logger/APIM errors | Handle_Logger_Function_Error events | > 5 / 15 min |
| Throttling | HTTP 429 from downstream | > 0 sustained |

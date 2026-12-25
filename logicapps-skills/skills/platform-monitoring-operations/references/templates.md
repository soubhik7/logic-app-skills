<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Monitoring & Operations - templates

## MON-T-runbook - Runbook template (per workflow)

```text
Purpose / business owner / support group
Trigger & schedule; expected volume; SLA
Dependencies (systems, secrets, queues, connections) and health checks
Normal signals (healthy day in logs/metrics)
Alerts -> likely causes -> actions
Known errors table (error text -> cause -> fix)
Reprocessing steps; Stop/start steps (FlowState); DR behaviour
Escalation contacts
```

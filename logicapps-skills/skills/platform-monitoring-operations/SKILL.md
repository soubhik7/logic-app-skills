---
name: platform-monitoring-operations
description: "Run-time operations for Logic Apps Standard integrations - Application Insights / Log Analytics KQL queries for runs, failures and correlation, alert rules (failed runs, DLQ depth, trigger lag, Logger errors), dashboards, dead-letter inspection and resubmission, run-history resubmit, runbook template, and handover checklist. Use when designing observability, writing alerts or KQL, handling a production incident, or reprocessing failed messages."
metadata:
  title: "Monitoring & Operations"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "operate"
  profiles: "A,B"
  group: "platform"
  legacy-name: "logicapp-monitoring-operations"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Monitoring & Operations

Run-time operations: telemetry sources, starter KQL, alert rules, dashboards, dead-letter inspection and resubmission, run-history resubmit, runbook template and handover checklist.

## When to use

- Designing observability
- Writing alerts or KQL
- Handling a production incident
- Reprocessing failed messages

## Load first

Read these skills before this one: `standards-project`, `standards-logging`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **MON-01** `must` - Query by the business key / correlation id fields defined in standards-logging; Profile B has no business log yet - use run history + App Insights and track the gap.
- **MON-02** `must` - Each alert has an owner and a runbook link.

## Procedure

DLQ-1. **Peek the DLQ; read DeadLetterReason, DeadLetterErrorDescription, user properties**
DLQ-2. **Classify: transient -> resubmit as-is; data defect -> fix at source or patch then resubmit; bug -> fix, release, resubmit**
DLQ-3. **Resubmit by sending a copy to the source queue (new MessageId normally; rely on idempotency); record who/when/why**
DLQ-4. **Never bulk-resubmit before the cause is fixed (poison loop; MaxDeliveryCount)**
DLQ-5. **Purge only with business sign-off; log the decision**
RESUBMIT. **Run-history resubmit re-runs with the same trigger payload; peek-lock messages are already settled and HTTP callers get no response - confirm the target is idempotent first**

## Checklist

- [ ] **MON-CL-1** Alerts live in Prod/DR, tested once by forcing a failure in QA
- [ ] **MON-CL-2** Runbook reviewed by support; DLQ owner named
- [ ] **MON-CL-3** Dashboards: runs, failures, DLQ, latency, logger error rate
- [ ] **MON-CL-4** Retention for logs/run history meets NFRs

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - MON-DT-sources Telemetry sources; MON-DT-alerts Alert rules (Prod/DR page on-call, lower envs email)
- [references/templates.md](references/templates.md) - MON-T-runbook Runbook template (per workflow)
- [references/examples.md](references/examples.md) - MON-EX-kql Starter KQL (verify table names in the workspace)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `setting.trackedProperties`, `setting.clientTrackingId`, `config.flowState`.

## Related skills

`logicapps-troubleshooting`, `platform-cicd-deployment`, `quality-documentation`, `logicapps-catalog`

## Next

`logicapps-troubleshooting`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

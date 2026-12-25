<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Decision log (inner-loop decision store) - templates

## DLOG-T-entry - Decision entry (written by Add-DecisionEntry.ps1)

Target path: `docs/integrations/<ID>/decisions.md`

```markdown
## DEC-I003797-007  Use sessions on sbq-teta-payroll
- type: design            # design | gate | assumption | deviation | question
- status: proposed        # proposed | approved | rejected | superseded
- proposed-by: agent (session 2026-11-26T11:02Z)
- context: LLD 4.2 requires per-employee ordering
- options: (a) sessions keyed on employeeId (b) concurrency 1 (c) no ordering
- decision: (a)
- rationale: keeps throughput; ordering per employee only
- evidence: lld.md#4.2 (sha256 9f3c0a1b2c3d), skill servicebus-entity-design SB-04
- affects: infra/servicebus.bicep, src/LogicApps/app/wf-TetaToASB-Publish/workflow.json
- verify: bicep:queue[sbq-teta-payroll].requiresSession == true
- approved-by:            # a person only (@handle)
- approved-on:
- supersedes:
```

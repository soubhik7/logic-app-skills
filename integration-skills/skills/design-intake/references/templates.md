<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Design Intake (LLD / discussion / docs -> Design Brief) - templates

## DIN-T-brief - Design Brief

Target path: `docs/design/<workflow-name>.md`

```markdown
# Design Brief: wf-<Source>to<Target>-<Entity>
Status: DRAFT | APPROVED by <name> on <date>
Sources: <list with versions/dates>
## 1. Summary
## 2. Decisions & assumptions (A1..An - each CONFIRMED or ASSUMED-DEFAULT)
## 3. Trigger
## 4. Flow (design-to-action table)
| # | LLD ref | Business step | Workflow action name | Type | Input | Output | On failure | Skill |
|---|---|---|---|---|---|---|---|---|
| 1 | Box "Receive" | Read queue | When_messages_are_available... | ServiceProvider trigger | - | message | n/a | logicapps-triggers |
## 5. Decision points (id, business rule, expression, true path, false path)
## 6. Data mapping (source field -> target field, rule)
## 7. Error matrix (step, error, class, disposition, log, run status)
## 8. Configuration (new app settings per env, secrets, connections, queues, routing)
## 9. Child workflows (if any) - see design-decomposition
## 10. Test scenarios (id, input, expected outcome) - see quality-traceability-testing
## 11. Open questions (must be empty before APPROVED)
## 12. Review findings (security / performance)
## 13. Evidence register (element | used in | tag | evidence) - see governance-grounding
```

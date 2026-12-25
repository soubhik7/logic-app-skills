---
name: quality-gates
description: "Final workflow quality-gate evaluation and report - 11 gates (requirements, structure, schemas/mapping, auth/secrets, retry/timeout/recovery, idempotency, logging/correlation/alerting, tests, environment config/deployment, security/maintainability/docs, compliance with central skills), each marked Passed / Failed / Blocked / Not Applicable with mandatory evidence. Use before declaring any workflow complete, in the orchestrator final report, and in code review."
metadata:
  title: "Workflow Quality Gates (evidence-based completion)"
  status: "proposed"
  since: "1.1.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-quality-gates"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Workflow Quality Gates (evidence-based completion)

Final quality-gate evaluation: 11 gates, each Passed / Failed / Blocked / Not Applicable with mandatory evidence; overall READY / NOT READY / READY WITH BLOCKERS.

## When to use

- Before declaring any workflow complete
- In the orchestrator final report (end of Phase 6)
- In code review

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **QG-01** `mustNot` - Report a gate Passed without evidence. 'Looks right', 'should work' and 'per the skill' are not evidence.
- **QG-02** `must` - Anything that depends on an [UNVERIFIED] element is at best Blocked.
- **QG-03** `must` - Overall READY only when every gate is Passed or Not Applicable; any Failed -> NOT READY; any Blocked (no Failed) -> READY WITH BLOCKERS (never 'production-ready').
- **QG-04** `must` - Commands shown as evidence must have been run in the session; quote the exit code / summary line.
- **QG-05** `must` - Run project scripts with powershell -NoProfile -File <script> under the existing execution policy.
- **QG-06** `mustNot` - Override, relax or bypass the execution policy; if it blocks a script, mark the gate Blocked, report the message, let the user decide (e.g. signed scripts or Unblock-File after review).

## Outputs

- `docs/quality/<wf>-quality-gates.md` (Quality-gate report) - 

## Checklist

- [ ] **QG-CL-1** All 11 gates have a status and evidence/justification
- [ ] **QG-CL-2** Overall status follows QG-03
- [ ] **QG-CL-3** Blocked items list exactly what is needed to unblock
- [ ] **QG-CL-4** Report saved in docs/quality/ and summarised in the final response

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - QG-DT-status Status values (exactly one per gate); QG-DT-gates The gates
- [references/templates.md](references/templates.md) - QG-T-report Report format

## Related skills

`orchestration-sdlc`, `quality-traceability-testing`, `quality-code-review`, `logicapps-validate`, `governance-skills`

## Next

`quality-documentation`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

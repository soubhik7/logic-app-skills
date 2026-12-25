---
name: quality-gates
description: "Final pipeline quality-gate evaluation and report for Azure Data Factory - gates for requirements, structure, naming, linked services and secrets, retry and timeout, idempotency, logging and audit, tests, environment configuration and compliance with the central skills - each marked Passed, Failed, Blocked or Not Applicable with mandatory evidence. Use before declaring any pipeline complete."
metadata:
  title: "Quality gates"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Quality gates

Every gate is Passed, Failed, Blocked or Not Applicable, and Passed needs evidence. Anything resting on an UNVERIFIED element is at best Blocked. The overall result is READY, READY WITH BLOCKERS or NOT READY, never production-ready.

## When to use

- Before declaring a pipeline complete
- Writing the final report or a review

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **QG-01** `mustNot` - Report a gate Passed without evidence. "Looks right", "should work" and "per the skill" are not evidence.
- **QG-02** `must` - Anything that depends on an UNVERIFIED element is at best Blocked.
- **QG-03** `must` - Overall READY only when every gate is Passed or Not Applicable; any Failed means NOT READY; any Blocked without a Failed means READY WITH BLOCKERS, never production-ready.
- **QG-04** `must` - Commands shown as evidence must have been run in the session; quote the exit code or summary line.
- **QG-05** `must` - Run project scripts under the existing execution policy.
- **QG-06** `mustNot` - Relax or work around the execution policy; if it blocks a script, mark the gate Blocked, report the message and let the user decide.

## Checklist

- [ ] **QG-CL-1** Each gate has a status and evidence
- [ ] **QG-CL-2** Overall result follows QG-03

## Related skills

`adf-validate`, `quality-judging`, `quality-security-review`, `quality-code-review`, `adf-unit-testing`

Machine-readable rules: `assets/rules.json`.

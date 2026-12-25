---
name: quality-judging
description: "How builds are judged for Azure Data Factory - the product judge (requirement by requirement against the LLD and acceptance criteria), the LLM judge (engineering quality rubric) and the outer-loop judge - with the JSON verdict schema, evidence rules and the NFR catalogue (REL, SEC, PERF, OBS, COST ids). Use when judging a build, writing acceptance criteria or checking NFRs."
metadata:
  title: "Judges, verdict format and NFR catalogue"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Judges, verdict format and NFR catalogue

Judges answer JSON only (assets/verdict.schema.json) with yes or no per criterion and evidence. The product judge checks the LLD, the LLM judge checks engineering quality (ERR, IDEM, SEC, OBS, PERF, NAME, MAINT). Inner-loop judges are advisory; the person decides.

## When to use

- Judging a finished build (Gate B)
- Writing acceptance criteria
- Checking reliability, security, performance, observability or cost NFRs

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **JDG-01** `must` - Answer with JSON only that matches assets/verdict.schema.json: judge, integration, verdict (pass, fail or needs-human), criteria[] with id, pass and evidence.
- **JDG-02** `must` - Every criterion needs evidence: the file and path or JSON pointer plus the LLD section, acceptance id or NFR id. No evidence means pass is false.
- **JDG-03** `mustNot` - A judge never builds, fixes or edits files, and never judges its own work.
- **JDG-04** `must` - The verdict is pass only when every criterion passes; needs-human when the LLD is ambiguous for a criterion.
- **JDG-05** `must` - An approved deviation decision makes a differing implementation pass; cite its decision id.
- **JDG-06** `must` - The outer-loop judge uses a reasoning-tier model of a different family than the builder; its scores count only after calibration against human labels.
- **JDG-07** `should` - Be blind to which run used which skill version.
- **JDG-08** `must` - Inner-loop judges are advisory; the person decides at Gate B.

## Checklist

- [ ] **JDG-CL-1** One product criterion per LLD step
- [ ] **JDG-CL-2** Every applicable NFR id checked
- [ ] **JDG-CL-3** Verdict JSON validates against the schema

## Related skills

`quality-gates`, `quality-code-review`, `quality-security-review`, `adf-unit-testing`

## Next

`quality-gates`

Machine-readable rules: `assets/rules.json`.

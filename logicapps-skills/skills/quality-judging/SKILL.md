---
name: quality-judging
description: "How builds are judged - the product judge (requirement by requirement against the LLD and acceptance criteria), the LLM judge (engineering quality rubric) and the outer-loop reasoning judge - with the JSON verdict schema, evidence rules, calibration against human labels and the shared NFR catalogue (REL, SEC, PERF, OBS, COST ids). Use when judging or verifying a build, writing acceptance criteria, or checking NFRs."
metadata:
  title: "Judges, verdict format and NFR catalogue"
  status: "proposed"
  since: "3.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Judges, verdict format and NFR catalogue

Two judges grade every build: product-judge (does it meet the LLD, requirement by requirement) and llm-judge (engineering quality). Both answer JSON only (assets/verdict.schema.json) with yes/no per criterion and evidence; the subagentStop hook rejects other answers. The outer-loop judge runs in CI on a reasoning model from a different family and counts only after >= 90% agreement with human labels. NFR ids: references/nfr-catalogue.md; LLM rubric: references/llm-judge-rubric.md.

## When to use

- Judging or verifying a finished build (Gate B)
- Writing acceptance criteria (acceptance.md / acceptance.json)
- Checking reliability, security, performance, observability or cost NFRs

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **JDG-01** `must` - Answer with JSON only that matches assets/verdict.schema.json: judge, integration, verdict (pass | fail | needs-human), criteria[] with id, pass (true/false) and evidence.
- **JDG-02** `must` - Every criterion needs evidence: artifact file:line or JSON pointer plus the LLD section, acceptance id or NFR id. No evidence = pass false.
- **JDG-03** `mustNot` - A judge never builds, fixes or edits files, and never judges its own work (the builder is a different agent).
- **JDG-04** `must` - Verdict pass only when every criterion passes; needs-human when the LLD is ambiguous for a criterion.
- **JDG-05** `must` - An approved deviation decision makes a differing implementation pass; cite its DEC id.
- **JDG-06** `must` - Outer-loop judge: reasoning-tier model of a different family than the builder; its scores count only after calibration agreement >= 0.9 on evals/judges/calibration (central repo).
- **JDG-07** `should` - Be blind to which run used which skill version (uplift evals compare with and without the skill).
- **JDG-08** `must` - Inner-loop judges are advisory; the person decides at Gate B.

## Checklist

- [ ] **JDG-CL-1** One product criterion per acceptance row / LLD step
- [ ] **JDG-CL-2** Every applicable NFR id checked with the check type from the catalogue
- [ ] **JDG-CL-3** Verdict JSON validates against assets/verdict.schema.json

## Related skills

`quality-gates`, `quality-traceability-testing`, `quality-code-review`, `governance-decision-log`

## Next

`quality-gates`

Machine-readable rules: `assets/rules.json`.

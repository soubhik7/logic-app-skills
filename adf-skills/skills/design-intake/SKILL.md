---
name: design-intake
description: "How a design document is turned into the design brief for Azure Data Factory - extract sources, targets, steps, schedule, error handling, logging and security, map every LLD box to a pipeline part, list open questions with proposed defaults and wait for approval before any pipeline JSON is written. Use at the start of a build from an LLD or a described requirement."
metadata:
  title: "Design intake and design brief"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Design intake and design brief

The design brief is the traceability anchor: every LLD step maps to an activity name, every unknown is an open question with a proposed default, and nothing is generated until the user approves it.

## When to use

- Starting a build from an LLD or a requirement
- Preparing Gate A

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **INT-01** `mustNot` - Write pipeline JSON until the design brief is approved by the user.
- **INT-02** `must` - Every LLD box or arrow appears in the brief or is marked out of scope with a reason.
- **INT-03** `must` - Every activity name in the brief is the exact name used in the pipeline.
- **INT-04** `must` - Keep the brief in the repository; it is the traceability anchor.
- **INT-05** `mustNot` - Invent systems, endpoints, field names or secret names; unknown means a question.

## Checklist

- [ ] **INT-CL-1** Open questions each have a proposed default
- [ ] **INT-CL-2** Brief approved

## Related skills

`orchestration-lld-build`, `orchestration-sdlc`, `governance-grounding`, `adf-pipeline-new`

Machine-readable rules: `assets/rules.json`.

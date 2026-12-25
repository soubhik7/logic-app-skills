---
name: quality-code-review
description: "Code review checklist for generated Azure Data Factory pipeline JSON - structure and layout, naming, explicit dependencies, parameterisation, failure path, idempotency, readability of expressions and traceability to the LLD - with a findings table format. Use when reviewing a generated or edited pipeline."
metadata:
  title: "Code review"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "review"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Code review

Review against the project standards: layout, naming, dependencies, parameters, error handling, idempotency and traceability. Findings carry a rule id, a location and a fix.

## When to use

- Reviewing a generated or edited pipeline
- Preparing Gate B

## Load first

Read these skills before this one: `governance-grounding`, `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CR-01** `must` - Check every rule R1 to R10 of the project standards and report each finding with its rule id.
- **CR-02** `must` - Check that every activity traces to an LLD step and every TODO is listed.
- **CR-03** `should` - Flag expressions that are hard to read and propose a variable or a child pipeline.
- **CR-04** `mustNot` - Fix files during a review; report findings and let the builder change them.

## Checklist

- [ ] **CR-CL-1** Findings table covers R1 to R10

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `rule.*`.

## Related skills

`quality-security-review`, `quality-gates`, `adf-validate`, `quality-judging`

Machine-readable rules: `assets/rules.json`.

---
name: adf-troubleshooting
description: "How to diagnose a failing or misbehaving Azure Data Factory pipeline from the pipeline JSON and the run error: read the error code and activity, check dependencies, expressions, linked service access, timeouts and limits, then propose the smallest fix. Use when a pipeline fails validation or at run time."
metadata:
  title: "Troubleshooting ADF pipelines"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "operate"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Troubleshooting ADF pipelines

Start from the failing activity and its error code, then check in order: dependsOn and conditions, expressions, parameters, linked service access, policy and limits. Propose the smallest fix and re-validate.

## When to use

- A pipeline run failed or a validator error is unclear
- A pipeline runs but produces the wrong result

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TSH-01** `must` - Name the failing activity, its type and the exact error code or message before proposing a fix.
- **TSH-02** `must` - Check dependsOn conditions first: a Skipped dependency often explains an activity that never ran.
- **TSH-03** `must` - Check expression pitfalls (Lookup output shape, string versus number, self-reference) before changing activities.
- **TSH-04** `should` - Compare against the limits (activity count, ForEach items, Lookup 5,000 rows / 4 MB) when the error mentions size or count.
- **TSH-05** `mustNot` - Make several unrelated changes at once; one fix per hypothesis, then re-validate.

## Checklist

- [ ] **TSH-CL-1** Root cause stated with evidence
- [ ] **TSH-CL-2** Fix is minimal and re-validated

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `expr.pitfall.*`, `standard.pipeline.limits`, `setting.activityPolicy`.

## Related skills

`adf-validate`, `adf-expressions`, `adf-error-handling`, `adf-linked-services`, `quality-performance-limits`

Machine-readable rules: `assets/rules.json`.

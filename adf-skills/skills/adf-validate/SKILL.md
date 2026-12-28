---
name: adf-validate
description: "What the Azure Data Factory validator checks (names, dependencies, policies, loops and conditions nesting, variables, expressions, secrets, failure handling) and how to read and fix its findings. Use after generating or editing a pipeline, and before handing a build to review."
metadata:
  title: "Validate pipelines"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Validate pipelines

Run the validator after every generation or edit and fix every error. Warnings are reported, not hidden. A finding id maps to a rule in a skill and, where it exists, to a catalogue entry.

## When to use

- After generating or editing a pipeline
- Before Gate B
- Reading a validator finding

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **VAL-01** `must` - Run the validator on the project folder after every generation or edit and reach 0 errors before Gate B.
- **VAL-02** `must` - Report every warning in the build report; a warning may be accepted only with a recorded reason.
- **VAL-03** `mustNot` - Edit a validator finding away by silencing the rule; fix the pipeline.
- **VAL-04** `should` - Fix errors in the order they are reported: structure and names first, then dependencies, then policies and expressions.
- **VAL-05** `must` - Evaluate the project in the order linked service, dataset, trigger, pipeline, and fix the first stage with errors first: later findings may be its effect.

## Contract (capability routing)

- Provides: `pipeline:validate`
- Modes: validate

## Checklist

- [ ] **VAL-CL-1** Validator ran on the final files
- [ ] **VAL-CL-2** 0 errors; warnings listed
- [ ] **VAL-CL-3** All four stages evaluated, in order

## Related skills

`adf-pipeline-generator`, `adf-troubleshooting`, `quality-gates`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

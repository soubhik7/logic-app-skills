---
name: adf-pipeline-generator
description: "The core rules every generated Azure Data Factory pipeline must follow: create-only, no build before the design is approved, one pipeline file per pipeline, explicit dependencies, TODO placeholders instead of invented values, and how the generator reports what it could not decide. Use for every generation or build run."
metadata:
  title: "Pipeline generator rules"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "generate"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Pipeline generator rules

The generator creates, it does not modify. It never builds before Gate A, never invents values, always writes explicit dependsOn and reports every TODO and UNVERIFIED item.

## When to use

- Any generation or build run of pipeline JSON
- Deciding what the generator may and may not do

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **GEN-01** `mustNot` - Modify, overwrite or regenerate over an existing pipeline, dataset, linked service or trigger. This skill is create-only; an existing target is reported as EXISTS and left untouched.
- **GEN-02** `mustNot` - Generate any file before the Design Brief is approved at Gate A.
- **GEN-03** `must` - Write one pipeline per file under pipeline/, with the file name equal to the pipeline name.
- **GEN-04** `must` - Every activity has an explicit dependsOn except the first; the order of activities in the file never implies execution order.
- **GEN-05** `must` - A value without an LLD source is a <TODO:...> placeholder or a recorded ASSUMED-DEFAULT, never an invented value.
- **GEN-06** `must` - dependsOn names only activities of the same container (pipeline, or the same branch of a container activity).
- **GEN-07** `must` - Environment values come from global parameters or linked service properties, never literals (rule R1).
- **GEN-08** `mustNot` - Write a secret value; use Key Vault references and managed identity (rule R2).
- **GEN-09** `should` - Keep JSON in the layout ADF Studio writes: 4-space indent, standard key order (rule R8).
- **GEN-10** `must` - Finish with the validator and report errors, warnings, TODO and UNVERIFIED items in the build report.

## Contract (capability routing)

- Provides: `pipeline:generate`
- Modes: create

## Checklist

- [ ] **GEN-CL-1** No existing file was changed
- [ ] **GEN-CL-2** Every dependsOn resolves inside its container
- [ ] **GEN-CL-3** TODO and UNVERIFIED items are listed in the report

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `standard.layout`, `standard.alwaysFirst`, `rule.*`.

## Related skills

`adf-pipeline-new`, `adf-validate`, `orchestration-lld-build`, `quality-gates`, `adf-catalog`

## Next

`adf-validate`

Machine-readable rules: `assets/rules.json`.

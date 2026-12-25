---
name: adf-pipeline-new
description: "Step-by-step procedure for creating a new Azure Data Factory pipeline from a requirement or LLD section: choose the profile, create the pipeline file from the project skeleton, add parameters and variables, add activities one by one with explicit dependencies, wire the failure path and audit, then validate. Use when starting a pipeline from scratch."
metadata:
  title: "Create a new ADF pipeline"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Create a new ADF pipeline

Build a pipeline in a fixed order: profile and skeleton, parameters and variables, activities in dependency order, failure path and audit, trigger, validation. Each step uses a catalogue shape.

## When to use

- Creating a pipeline that does not exist yet
- Turning an LLD section into pipeline JSON

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **NEW-01** `must` - Pick the profile first (standard.profiles): A for a batch ingestion pipeline, B for an orchestrator that calls child pipelines.
- **NEW-02** `must` - Start from the profile skeleton and keep its parameters, variables and failure path.
- **NEW-03** `must` - Add activities in dependency order; every activity except the first has an explicit dependsOn naming its predecessor and condition.
- **NEW-04** `must` - Name the pipeline, activities and parameters by the naming standards; a name given in the LLD wins verbatim.
- **NEW-05** `must` - Existing pipelines are not overwritten; report EXISTS and stop for that pipeline.
- **NEW-06** `should` - Run adf-validate after every few activities, not only at the end.

## Contract (capability routing)

- Provides: `pipeline:create`
- Modes: create

## Checklist

- [ ] **NEW-CL-1** Pipeline file is at pipeline/<name>.json
- [ ] **NEW-CL-2** Failure path and audit calls exist
- [ ] **NEW-CL-3** adf-validate reports 0 errors

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `standard.skeleton.*`, `standard.layout`, `pattern.errorHandling.common`.

## Related skills

`adf-pipeline-generator`, `adf-triggers`, `adf-error-handling`, `adf-validate`, `adf-catalog`

## Next

`adf-validate`

Machine-readable rules: `assets/rules.json`.

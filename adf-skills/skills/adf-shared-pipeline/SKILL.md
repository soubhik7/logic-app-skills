---
name: adf-shared-pipeline
description: "Rules for calling child pipelines with Execute Pipeline in Azure Data Factory - when to split a pipeline, how to pass parameters, waitOnCompletion, returning values and reusing shared pipelines instead of duplicating logic. Use for orchestrators, nested loops or conditions, and shared logging pipelines."
metadata:
  title: "Child and shared pipelines"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Child and shared pipelines

Split a pipeline when a loop or condition would nest, when logic repeats or when an orchestrator coordinates steps. The caller names the child exactly, passes parameters explicitly and says whether it waits.

## When to use

- A loop or condition would nest inside another
- Building an orchestrator (profile B)
- Reusing a shared pipeline

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ACT-06** `must` - Execute Pipeline names the child with typeProperties.pipeline.referenceName and sets waitOnCompletion explicitly (true when later steps need its result).
- **SHP-01** `must` - Pass every child input as an explicit parameter; the child does not read the caller's variables.
- **SHP-02** `should` - Reuse an existing shared pipeline (standards-shared-assets) before writing a new child.
- **SHP-03** `must` - A child that can fail ends in Fail, so a waiting parent sees the failure.
- **SHP-04** `mustNot` - Create circular pipeline calls.

## Contract (capability routing)

- Provides: `action:executePipeline`
- Modes: create

## Checklist

- [ ] **SHP-CL-1** Child exists or is a shared asset or a TODO
- [ ] **SHP-CL-2** waitOnCompletion is explicit

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.executePipeline`, `pattern.childPipeline.call`, `pattern.errorHandling.orchestrator`.

## Related skills

`adf-loops`, `adf-conditions`, `standards-shared-assets`, `adf-error-handling`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

---
name: adf-loops
description: "Rules for ForEach and Until loops in Azure Data Factory - items source, sequential versus parallel (batchCount up to 50), variables inside loops, the ban on nesting loops, Until timeout and exit conditions, and moving inner work to a child pipeline. Use when a requirement says for each, repeat or poll."
metadata:
  title: "Loops"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Loops

ForEach needs items and a deliberate isSequential or batchCount (maximum 50). Do not set a pipeline variable from a parallel loop. Until must have an exit expression and a timeout. Loops cannot contain loops: use a child pipeline.

## When to use

- A requirement says for each item, per file, per table, repeat until or poll
- Reviewing loop settings

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LOOP-01** `must` - Choose the loop by the need (decision table loop.decisionTable): ForEach for a known set, Until for polling.
- **LOOP-02** `must` - ForEach has typeProperties.items, an expression that returns an array.
- **LOOP-04** `must` - Set isSequential or batchCount deliberately; batchCount is at most 50 and the default parallelism is not left implicit.
- **LOOP-05** `mustNot` - Set a pipeline variable inside a parallel ForEach (iterations overwrite each other); use isSequential true or move the work to a child pipeline.
- **LOOP-10** `must` - Until sets an exit expression and an explicit timeout (the default is 7 days).
- **LOOP-14** `mustNot` - Place a ForEach or Until inside a ForEach or Until; move the inner loop into a child pipeline called with Execute Pipeline.
- **LOOP-15** `should` - Keep ForEach item sets below 100,000 and Lookup-fed sets below 5,000 rows.

## Contract (capability routing)

- Provides: `action:forEach`, `action:until`
- Modes: create

## Checklist

- [ ] **LOOP-CL-1** Parallelism is explicit
- [ ] **LOOP-CL-2** No loop is nested in a loop
- [ ] **LOOP-CL-3** Until has an exit and a timeout

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.forEach`, `action.until`, `loop.*`.

## Related skills

`adf-shared-pipeline`, `adf-activities-core`, `adf-conditions`, `quality-performance-limits`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

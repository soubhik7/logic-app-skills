---
name: adf-activities-data
description: "Rules for the Azure Data Factory data movement and transformation activities - Copy, Stored Procedure, Script - covering datasets, source and sink types, parallel copies and DIU, idempotent writes and parameterised datasets. Use when adding or reviewing Copy, Stored Procedure or Script activities."
metadata:
  title: "Data movement activities"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Data movement activities

Copy needs input and output datasets, a source and a sink; the sink must be idempotent (merge, delete-insert or overwrite of the window). Parallelism and DIU are set only when volume needs it.

## When to use

- Adding a Copy, Stored Procedure or Script activity
- Choosing source and sink behaviour

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ACT-02** `must` - Copy has an input dataset reference, an output dataset reference, typeProperties.source and typeProperties.sink.
- **ACT-03** `should` - Leave parallel copies and DIU at their defaults until a measured volume needs more; record the reason when you set them.
- **ACT-11** `must` - Writes are idempotent (rule R7): upsert or merge for tables, window-folder overwrite for files; a rerun must not duplicate data.
- **ACT-12** `must` - Datasets are parameterised (container, folder, file, table) and named DS_<Store>_<Format or Entity>.
- **ACT-13** `mustNot` - Embed a connection string, key or SAS token in a dataset; the linked service owns the credential.
- **ACT-14** `should` - Use a Stored Procedure activity for set-based work in a database and pass values as typed parameters.

## Contract (capability routing)

- Provides: `action:copy`, `action:storedProcedure`, `action:script`
- Modes: create

## Checklist

- [ ] **ACT-CL-3** Copy has both datasets and a source and sink
- [ ] **ACT-CL-4** A rerun does not duplicate data

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.copy`, `action.storedProcedure`, `action.script`, `dataset.*`, `pattern.incremental.*`.

## Related skills

`adf-linked-services`, `adf-incremental-load`, `adf-data-flows`, `adf-activities-core`, `quality-performance-limits`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

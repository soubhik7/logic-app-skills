---
name: adf-activities-core
description: "Rules for the Azure Data Factory control and utility activities - Lookup, Get Metadata, Filter, Set Variable, Append Variable, Wait, Delete, Validation - including explicit activity policy, firstRowOnly, variable declaration and the parallel-branch race rule. Use when adding or reviewing these activities."
metadata:
  title: "Core activities"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Core activities

Every activity with external effects sets an explicit policy; variables are declared before use and are not written from parallel branches; Lookup is for small sets only.

## When to use

- Adding Lookup, Get Metadata, Filter, Set Variable, Append Variable, Wait, Delete or Validation
- Reviewing activity policy and variable use

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ACT-01** `must` - Every activity that calls an external system sets policy.timeout and policy.retry explicitly; the 12-hour default is never kept silently (rule R4).
- **ACT-07** `should` - Lookup sets firstRowOnly deliberately: true for one row, false for a set (maximum 5,000 rows / 4 MB).
- **VAR-01** `must` - Declare every variable under pipeline variables before a Set Variable or Append Variable uses it.
- **CPX-03** `mustNot` - Set the same variable from two parallel branches (race); join the branches first or use separate variables.
- **ACT-08** `should` - Use Get Metadata plus an IfCondition (or Validation) to test a file exists; do not let Copy fail on a missing file.
- **ACT-09** `must` - Delete activities name the dataset and set enableLogging deliberately; never delete with a wildcard that can match more than the intended folder.
- **ACT-10** `should` - Keep Wait activities short and justified; prefer a trigger or an Until loop with a bounded timeout.

## Contract (capability routing)

- Provides: `action:lookup`, `action:getMetadata`, `action:filter`, `action:setVariable`, `action:appendVariable`, `action:wait`, `action:delete`, `action:validation`
- Modes: create

## Checklist

- [ ] **ACT-CL-1** All external activities have an explicit policy
- [ ] **ACT-CL-2** Every variable is declared

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.lookup`, `action.getMetadata`, `action.filter`, `action.setVariable`, `action.appendVariable`, `action.wait`, `action.delete`, `action.validation`, `setting.activityPolicy`.

## Related skills

`adf-loops`, `adf-conditions`, `adf-expressions`, `adf-pipeline-new`, `quality-performance-limits`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

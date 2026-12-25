---
name: adf-conditions
description: "Rules for IfCondition and Switch activities in Azure Data Factory - boolean expressions, switch on a single value with a default, branch activities that stay inside the branch, and the ban on nesting conditions inside conditions. Use when a requirement says if, otherwise, depending on or switch."
metadata:
  title: "Conditions"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Conditions

IfCondition needs a boolean expression; Switch needs an on value and a default. Conditions cannot contain conditions: split deeper logic into a child pipeline or a combined expression.

## When to use

- A requirement says if, otherwise, depending on or switch
- Reviewing branching

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **COND-01** `must` - IfCondition has typeProperties.expression that evaluates to a boolean.
- **COND-02** `must` - Switch has typeProperties.on and a default branch.
- **COND-03** `mustNot` - Place an IfCondition or Switch inside an IfCondition or Switch; combine the expressions or call a child pipeline.
- **COND-04** `should` - Use Switch when one value selects among three or more branches; use IfCondition for a yes/no decision.
- **COND-05** `must` - Activities after the branches depend on the container activity, not on an activity inside a branch.

## Contract (capability routing)

- Provides: `action:ifCondition`, `action:switch`
- Modes: create

## Checklist

- [ ] **COND-CL-1** Every Switch has a default
- [ ] **COND-CL-2** No condition is nested in a condition

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.ifCondition`, `action.switch`, `cond.*`.

## Related skills

`adf-loops`, `adf-expressions`, `adf-shared-pipeline`, `adf-unit-testing`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

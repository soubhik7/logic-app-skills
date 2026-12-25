---
name: adf-expressions
description: "How to write Azure Data Factory expressions correctly - references to parameters, variables, activity outputs and trigger values, string interpolation, null-safe access, date arithmetic and the common pitfalls with Lookup output, number versus string and self-referencing variables. Use when writing or reviewing dynamic content."
metadata:
  title: "Expressions"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Expressions

An expression is a string starting with @. Use the documented functions only, access activity output with activity(...).output, guard optional values with coalesce, and never reference a variable inside its own Set Variable.

## When to use

- Writing dynamic content for a property
- Fixing an expression error

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **EXP-01** `must` - Use only functions listed in the verified registry (expressionFunctions); an unknown function is reported, not guessed.
- **EXP-02** `must` - Reference activity output as @activity('Name').output... with the exact activity name; a renamed activity needs every reference updated.
- **EXP-03** `must` - Guard optional values with coalesce or a null-safe access (?.) before using them in a function.
- **EXP-04** `mustNot` - Reference a variable inside the Set Variable that assigns it; use a second variable.
- **EXP-05** `should` - Use interpolation @{...} only inside strings; use plain @expr for a whole value.
- **EXP-06** `must` - Convert types explicitly (int, string, formatDateTime); values read from Lookup or files arrive as strings.

## Checklist

- [ ] **EXP-CL-1** Every function is in the verified registry
- [ ] **EXP-CL-2** Activity names in expressions match the pipeline

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `expr.*`.

## Related skills

`adf-activities-core`, `adf-conditions`, `adf-loops`, `adf-troubleshooting`, `governance-grounding`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

---
name: logicapps-expressions
description: "Workflow Definition Language expression rules and tested patterns for this project - syntax forms (@ vs @{} interpolation), null-safe access ?[...], coalesce, string/date/collection/JSON/XML functions, item()/items('Loop') scope in nested Select and Foreach, multi-line expressions, escaping, keys that contain dots, and common mistakes. Use whenever writing or debugging any \"@...\" expression."
metadata:
  title: "Expressions"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-expressions"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Expressions

Workflow Definition Language expression rules and tested patterns: @ vs @{} interpolation, null-safe access, coalesce, string/date/collection/JSON/XML functions, multi-line expressions, escaping, StarterKit patterns and common mistakes. Function reference: catalog expression-functions.json; syntax/patterns/pitfalls: expressions.json.

## When to use

- Writing or debugging any "@..." expression

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **EXP-01** `must` - String literals inside expressions use single quotes; JSON strings use double quotes (escape \" when needed).
- **EXP-02** `must` - Null-safety: ?[] on every hop of external data; coalesce defaults '' / json('[]') / json('{}'); first()/last() on [] return null; body('A')['x'] without ? throws when missing.
- **EXP-03** `must` - Logger body keys such as "correlations.correlationId" are flat dotted names - keep exactly. _(profile A)_
- **EXP-04** `must` - Generate timestamps in UTC; use HH (24h) not hh.
- **EXP-05** `info` - div(int, int) is integer division - use 1024.0 for float.
- **EXP-06** `must` - xml() needs a single root and valid element names: xml(json(concat('{"Root":', string(coalesce(body, json('{}'))), '}'))).
- **EXP-07** `must` - Use the function reference (catalog) for names/signatures; newer functions (chunk, sort, reverse, isInt, isFloat, nthIndexOf, decimal, dateDifference, parseDateTime) are verifyBeforeUse.
- **EXP-08** `should` - Split very long expressions (> ~8192 chars or unreadable) into Compose steps or move into tested custom code.
- **EXP-09** `must` - Service Bus contentData is parsed only for JSON content type; otherwise json(base64ToString(...)). _(profile A)_
- **EXP-10** `must` - Inside a nested Select in a Foreach use items('Loop') for the outer item; item() is the Select element.
- **EXP-11** `must` - Move literal dates/tunables (bootstrap watermarks, cadences) into app settings.
- **EXP-12** `info` - Connector results can be flat or wrapped in body: coalesce both shapes (ADO /httprequest).

## Checklist

- [ ] **EXP-CL-1** Every external-sourced path uses ?[]
- [ ] **EXP-CL-2** coalesce on all collection inputs
- [ ] **EXP-CL-3** Types explicit where compared
- [ ] **EXP-CL-4** Every referenced action/variable exists (run logicapps-validate)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - EXP-DT-syntax Syntax forms
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `expr.*`, `finding.F-020`, `finding.F-025`.

## Related skills

`logicapps-conditions`, `logicapps-loops`, `logicapps-troubleshooting`, `governance-grounding`, `logicapps-catalog`

## Next

`logicapps-validate`

Machine-readable rules: `assets/rules.json`.

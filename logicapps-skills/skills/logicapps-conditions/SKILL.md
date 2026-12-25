---
name: logicapps-conditions
description: "All branching patterns for Logic Apps Standard in this project - If (and/or/not JSON shapes, comparison operators, else), Switch (cases/default), expression-level branching with if()/coalesce, runAfter-based branching, and the project's recoverable vs non-recoverable error decision (every branch that handles a Service Bus message ends in Complete or Dead-letter). Use when adding any conditional logic."
metadata:
  title: "Conditions & Branching"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-conditions"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Conditions & Branching

If (and/or/not, comparison operators, else), Switch (cases/default), expression-level if()/coalesce(), runAfter-based branching, the StarterKit condition patterns and the recoverable vs non-recoverable decision. Operators and patterns: catalog conditions.json.

## When to use

- Adding any conditional logic

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **COND-01** `must` - If expression = object tree of and/or/not with comparison leaves (equals, greater, greaterOrEquals, less, lessOrEquals, contains, startsWith, endsWith); each leaf takes exactly two operands [left, right].
- **COND-02** `must` - Literals keep their JSON type: 0 != '0'; cast mismatched types with string()/int().
- **COND-03** `must` - not wraps a single node: {"not": {"equals": ["@variables('X')", ""]}}.
- **COND-04** `may` - Compute a complex boolean in one expression and compare to true (Condition-Check_Recoverable_Error).
- **COND-05** `must` - Include else whenever the false path has meaning (missing data, no receiver); silent false = silent data loss. An empty else only for a deliberate no-op, named accordingly.
- **COND-06** `must` - Every If branch that handles a Service Bus message ends in Complete or Dead-letter. _(profile A)_
- **COND-07** `must` - Branch actions have independent runAfter chains (first action {}) and globally unique names.
- **COND-08** `info` - The If shows Succeeded when a branch ran; a failing inner action makes the If Failed.
- **COND-09** `should` - Use Switch for one value against 3+ constants; else nested If. Case values are literal constants and case-sensitive -> normalise with toLower(); always a default that logs + completes/dead-letters; case keys unique.
- **COND-10** `should` - Use expression-level if()/coalesce() for value selection; use an If action only when branches contain actions.
- **COND-11** `info` - runAfter branching (FAILED/TIMEDOUT handlers) is for error paths, not business decisions.
- **COND-12** `must` - Child workflow / tolerant calls: If runAfter [Succeeded, Failed, TimedOut] and test outputs('Call')?['statusCode'] = 200; else append the error. _(profile B)_
- **COND-13** `must` - Fixed-set membership: delimiter-wrapped contains with the haystack first; normalise case on the needle. _(profile B)_
- **COND-14** `must` - Previous-action outcome tests use actions('X')?['status'] equals 'Succeeded' and require the consumer to runAfter [Succeeded, Failed]. _(profile B)_
- **COND-15** `info` - runAfter status text is case-insensitive (Succeeded / SUCCEEDED both occur); use one spelling per workflow.
- **COND-16** `must` - Profile A Catch decision: recoverable = root-cause statusCode in 401, 429, 500, 502, 503, 504 -> Dead-letter (reason + description <= 3700 chars) + Error log + Terminate mapped code; everything else (other 4xx, transform/schema/expression failures without statusCode, no receiver) is non-recoverable -> Complete + Error log + Terminate 400. Copy Condition-Check_Recoverable_Error from catalog cond.pattern.recoverableError. _(profile A)_
- **COND-17** `must` - Profile B decision: caller error 4xx -> respond 400/422; 5xx/timeout -> 500/502. _(profile B)_

## Contract (capability routing)

- Provides: `pattern:condition`
- Modes: create

## Checklist

- [ ] **COND-CL-1** Null-safe operands (?[] + coalesce)
- [ ] **COND-CL-2** Types match in equals
- [ ] **COND-CL-3** else/default present and handled
- [ ] **COND-CL-4** Message lock resolved in every branch (A) / every path responds (B)
- [ ] **COND-CL-5** Branch action names globally unique

## References

Open only the file you need:

- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `cond.*`, `action.if`, `action.switch`.

## Related skills

`logicapps-error-handling`, `logicapps-expressions`, `logicapps-loops`, `logicapps-http-api`, `logicapps-catalog`

## Next

`logicapps-error-handling`

Machine-readable rules: `assets/rules.json`.

---
name: logicapps-loops
description: "All loop and collection-iteration patterns for Logic Apps Standard in this project - Foreach (sequential and parallel, concurrency), Until (with limits), and the loop-free alternatives Select, Filter array (Query), Join, Table, Compose with xpath/union. Includes variable-in-loop rules and error handling inside loops. Use when iterating over arrays or repeating until a condition."
metadata:
  title: "Loops & Collections"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-loops"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Loops & Collections

Foreach (sequential/parallel, concurrency, capped), Until (limits, polling, paging) and the loop-free alternatives Select, Filter array, Join, Table; variable-in-loop rules and per-item error handling. Prefer data-shaping actions over loops.

## When to use

- Iterating over arrays
- Repeating until a condition / paging
- Aggregating or reshaping collections

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LOOP-01** `should` - Prefer Select/Query/Join/Table over Foreach (one action, faster, cheaper, no variables).
- **LOOP-02** `must` - Wrap every Foreach source in coalesce(<array>, json('[]')).
- **LOOP-03** `must` - Reference the item with items('<Exact_Loop_Name>'); nested loops use the named form for outer items.
- **LOOP-04** `must` - Default concurrency is 20; set repetitions 1 (or operationOptions Sequential) whenever iterations touch shared state (variables, same file/blob, ordered sends). Max 50.
- **LOOP-05** `mustNot` - SetVariable / AppendToArrayVariable / IncrementVariable inside a parallel Foreach (race) - unless entries are keyed and order-independent (wf-ado-status-master Phase A; atomicity UNVERIFIED).
- **LOOP-06** `must` - Variables cannot be initialised inside a loop.
- **LOOP-07** `must` - Large sets: batch/chunk with take()/skip() windows in Until (chunk() availability is a CONFLICT to verify).
- **LOOP-08** `should` - Per-item failure policy: Scope + runAfter-FAILED sibling only when partial success is acceptable; otherwise let the loop fail into Catch.
- **LOOP-09** `must` - Cap fan-out to external APIs with take(<array>, N), name the cap in the Design Brief and report how many items were dropped.
- **LOOP-10** `must` - Until: always both limit.count and limit.timeout (defaults 60 / PT1H are too generous); expression evaluated after each iteration (do-while); condition variables initialised at top level.
- **LOOP-11** `must` - After an Until, detect a limit exit and treat it as an error (Terminate/log; do not advance a watermark).
- **LOOP-12** `must` - SetVariable cannot reference its own variable: merge through a temp variable (tmpCollection) when paging.
- **LOOP-13** `must` - Variable aggregation (AppendToArrayVariable) only when unavoidable, in a sequential Foreach, array declared at top level.

## Contract (capability routing)

- Provides: `pattern:loop`
- Modes: create

## Checklist

- [ ] **LOOP-CL-1** Loop-free alternative considered
- [ ] **LOOP-CL-2** Sources coalesced; concurrency explicit and justified
- [ ] **LOOP-CL-3** No shared-state races
- [ ] **LOOP-CL-4** Until limits set and limit exit detected
- [ ] **LOOP-CL-5** Caps reported; per-item failure policy decided

## References

Open only the file you need:

- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `loop.*`, `action.foreach`, `action.until`, `action.select`, `action.query`, `action.join`, `action.table`, `setting.concurrency.foreach`, `setting.operationOptions`, `setting.untilLimits`, `finding.F-012`, `finding.F-016`, `finding.F-021`.

## Related skills

`logicapps-conditions`, `logicapps-error-handling`, `quality-performance-limits`, `logicapps-watermark-paging`, `logicapps-http-api`, `logicapps-catalog`

## Next

`logicapps-conditions`, `logicapps-error-handling`

Machine-readable rules: `assets/rules.json`.

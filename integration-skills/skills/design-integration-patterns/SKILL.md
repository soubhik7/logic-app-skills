---
name: design-integration-patterns
description: "Tested design patterns for complex Logic Apps Standard flows - parallel branches and fan-out/fan-in, scatter-gather, batching and aggregation, idempotency and duplicate detection, saga/compensation, multi-step validation chains, content-based routing to multiple partners, claim-check for large payloads, polling with state, retries with backoff, ordering, throttling, long-running callbacks. Use when the design has more than a linear receive-transform-deliver flow."
metadata:
  title: "Complex Patterns"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-complex-patterns"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Complex Patterns

Tested design patterns P1-P18 for flows beyond linear receive-transform-deliver: parallel fan-out/fan-in, scatter-gather, batching, idempotency, saga, routing, validation chain, claim-check, polling with state, backoff, ordering/throttling, callbacks, sync request/response, staggered fan-out, watermark sync, per-item isolation, parallel build/sequential publish, preview mode. Each pattern: catalog patterns.json.

## When to use

- The design has more than a linear receive-transform-deliver flow

## Load first

Read these skills before this one: `standards-project`, `design-intake`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CPX-01** `must` - Every pattern still obeys Try/Catch, logging, appsetting and lock-resolution rules.
- **CPX-02** `must` - Name the pattern id next to each step in the Design Brief ('P4 idempotency'); a need outside P1-P18 = state the approach and ask before building.
- **CPX-03** `mustNot` - SetVariable the same variable from two parallel branches.
- **CPX-04** `must` - When branches run in parallel, the Catch error stack covers every failed branch.
- **CPX-05** `must` - Multi-receiver delivery is a requirement change (default: first receiver only); complete the message only after all required receivers succeeded. _(profile A)_
- **CPX-06** `must` - Sessions need RequiresSession queues in every env queue.json - confirm with the user. _(profile A)_
- **CPX-07** `must` - P14: only for independent children; children must respond on failure and the parent Catch must listen on [FAILED, TIMEDOUT]; keep tunable delays in settings. _(profile B)_
- **CPX-08** `must` - P17: whenever concurrent writers target the same artifact, publish sequentially. _(profile B)_
- **CPX-09** `must` - P18: put the preview flag check immediately before the first side-effecting action. _(profile B)_

## Contract (capability routing)

- Provides: `pattern:content-routing`, `pattern:idempotency`
- Modes: create

## Checklist

- [ ] **CPX-CL-1** Parallel branches don't write shared variables
- [ ] **CPX-CL-2** Every side effect has idempotency or compensation defined
- [ ] **CPX-CL-3** Lock resolved on every path incl. partial failures (A)
- [ ] **CPX-CL-4** Error stack covers multiple failures when parallel
- [ ] **CPX-CL-5** New queues/settings/containers added to all envs

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CPX-DT-index Pattern index
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.P*`.

## Related skills

`design-decomposition`, `logicapps-loops`, `logicapps-conditions`, `logicapps-error-handling`, `logicapps-watermark-paging`, `logicapps-http-api`, `logicapps-catalog`

## Next

`design-decomposition`, `logicapps-workflow-new`

Machine-readable rules: `assets/rules.json`.

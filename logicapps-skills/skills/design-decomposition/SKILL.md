---
name: design-decomposition
description: "How to split a large or complex Logic Apps Standard design into a parent workflow plus child workflows (or several workflows connected by queues) - when to split, child workflow contract (HTTP Request trigger + Response), how the parent calls the child (Http action to an app-setting URL with the ##replace-signature## placeholder when the parent is synchronous and the child logs; Workflow action only for a full end-to-end dependency), passing correlation/logging context, error propagation, naming, and Standard limits. Use when a design has more than ~40 actions, reusable sub-flows, or independent stages."
metadata:
  title: "Decomposition"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-decomposition"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Decomposition

Split a large or complex design into a parent plus child workflows (synchronous) or queue-connected stages (asynchronous): when to split, child contract, how to call the child (non-blocking Http call vs Workflow action, DEC-11), correlation context, error propagation, naming, limits; observed StarterKit chains.

## When to use

- A design has more than ~40 actions, reusable sub-flows or independent stages

## Load first

Read these skills before this one: `standards-project`, `design-intake`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **DEC-01** `info` - Design around limits: 500 actions/workflow (stateful), nesting depth 8, 100k Foreach iterations, 5000 actions per Foreach iteration set; large definitions slow the designer.
- **DEC-02** `must` - Child: Request trigger (POST) with an explicit schema, its own Try/Catch, Catch returns a 4xx/5xx Response (not Terminate-only) so the parent can branch.
- **DEC-03** `must` - Child input contract includes context: {correlationId, businessId, parentRunId, payload}; child sets transactionId.previous = parentRunId and keeps the correlationId (Profile B has no correlation fields yet - add them with a logging sink).
- **DEC-04** `must` - Parent reads outputs('Call')?['statusCode'] and body(...); a non-2xx child fails the action -> Catch, unless the next action runs after Failed/TimedOut and branches on statusCode; child Response body shaped {status, errorKind, message} so recoverability can be decided (400-class = non-recoverable).
- **DEC-05** `must` - The Service Bus lock belongs to the parent; children never complete/dead-letter it. _(profile A)_
- **DEC-06** `must` - Add Workflows.<child>.FlowState to all env files; test each child independently (HTTP) and in the parent.
- **DEC-07** `must` - Queue-connected stages: new queue in all env queue.json + <Stage>-SourceQueue setting; correlationId in body AND userProperties; stage 1 completes its message only after the send succeeded. _(profile A)_
- **DEC-08** `must` - Naming: parent wf-<Source>to<Target>-<Entity>; children wf-Child-<Verb><Noun>; stages wf-<Entity>-Stage<n>-<Purpose>; Profile B wf-<domain>-<verb>-<entity>; document the relationship in README.
- **DEC-09** `must` - Each workflow builds its own LoggingData and logs received/delivered/error; businessMarker says 'Child <name> ...'.
- **DEC-10** `info` - Observed (B): wf-leanix-syncall-recurring -> 7 sync children (clock + fan-out, no payload); wf-ado-status-master -> wf-ado-ir-fetch -> wf-ado-spec-transform -> wf-ado-ppt-generator (typed contracts, preview mode, only the deck writer touches Blob, run sequentially). _(profile B)_
- **DEC-11** `must` - How the parent calls a child (company standard Non-Blocking Child Workflow Calls): when the parent runs synchronously, the child logs, and logging must not delay the parent, call the child with an Http action whose uri is @appsetting('<child URL setting>') (CFG-14, catalog action.http.childWorkflow) and let the child answer with its Response as soon as the business result is known, before its own logging (early response). The built-in Workflow action (action.workflow) makes the parent wait for the whole child run, logging included: use it only when the parent needs full end-to-end completion and the child's logging is lightweight and guaranteed. State the choice per child in the Design Brief. Never put a trigger callback URL or signature in workflow.json.

## Contract (capability routing)

- Provides: `pattern:child-workflow`
- Modes: create

## Checklist

- [ ] **DEC-CL-1** Child contract has schema + correlation context
- [ ] **DEC-CL-2** Child has Try/Catch and always returns a Response
- [ ] **DEC-CL-3** Only the parent touches the Service Bus lock
- [ ] **DEC-CL-4** Parent maps child failure to recoverable/non-recoverable
- [ ] **DEC-CL-5** FlowState settings and README relationship added
- [ ] **DEC-CL-6** logicapps-validate passes for all workflows (child folders exist)
- [ ] **DEC-CL-7** Each child call is an Http call to an app-setting URL (DEC-11) or a justified Workflow action

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - DEC-DT-split When to split
- [references/templates.md](references/templates.md) - DEC-T-brief9 Design Brief section 9 additions
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.decomposition.childWorkflow`, `pattern.decomposition.queueConnected`, `action.http.childWorkflow`, `action.workflow`, `trigger.request`, `pattern.P14`, `pattern.P16`, `standard.naming.workflowFolder`.

## Related skills

`design-integration-patterns`, `logicapps-http-api`, `logicapps-oauth-token-caching`, `logicapps-catalog`, `logicapps-settings-connections`

## Next

`logicapps-workflow-new`

Machine-readable rules: `assets/rules.json`.

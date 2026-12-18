<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Decomposition - notes

## A. Child workflow (synchronous, in-process) - same Logic App

- Folder `wf-<Parent-ish-or-shared-name>` e.g. `wf-Child-SendToPartner`; trigger `Request` (kind Http, POST) with an explicit schema; ends with `Response`.

- Parent reads `outputs('Call_Child_...')?['statusCode']` and `body(...)`. A non-2xx from the child fails the action -> parent Catch. Keep the child's `Response` body shaped `{ "status": "", "errorKind": "", "message": "" }` so recoverability can be decided (400-class = non-recoverable).

## B. Queue-connected workflows (asynchronous, decoupled)

Stage 1 sends to an internal queue (`sbq-petcenrichscxwhmprc-<stage>-<env>`), stage 2 triggers on it. Use when stages must scale/fail independently or are long-running.

## Observed in the StarterKit app (Profile B)

- Contracts are the child's trigger `schema` plus status codes (`200` ok, `422` nothing to do, `500` failure); there is no `correlationId`/`parentRunId` yet - add them when a logging sink is chosen so child runs can be tied to the parent.

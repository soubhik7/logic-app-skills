---
name: logicapps-error-handling
description: "The project's mandatory Try/Catch error-handling architecture for Logic Apps Standard - runAfter statuses, Catch scope with Filter/Select/Logger/Terminate, retry policies, recoverable (dead-letter) vs non-recoverable (complete) Service Bus handling, logger-failure isolation, and message-lock rules. Use for any new workflow or whenever failure paths are touched."
metadata:
  title: "Error Handling"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-error-handling"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Error Handling

Mandatory Try/Catch architecture: runAfter statuses, Catch with Filter/Select/Logger/Terminate, retry policies, recoverable (dead-letter) vs non-recoverable (complete) Service Bus handling, logger-failure isolation; the HTTP profile (Response-based Catch, orchestrator 502, Catch must listen for FAILED).

## When to use

- Any new workflow
- Whenever failure paths are touched

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ERR-01** `must` - Architecture (A): Initialize_variables -> Try (logger start, business, Complete, logger success) -> Catch runAfter Try [FAILED, TIMEDOUT] (Filter_Try_Scope_Errors, Format_Errors, error logger, Condition-Check_Recoverable_Error, Terminate Failed). Copy from the reference workflow. _(profile A)_
- **ERR-02** `must` - Include SKIPPED when a predecessor may be skipped; Catch steps that must run even when a previous Catch step failed list all four statuses.
- **ERR-03** `must` - Catch filter excludes logger failures and 'No dependent actions succeeded' cascades; body('Format_Errors')?[0] is the root cause; result('Try') lists only direct children.
- **ERR-04** `must` - Service Bus disposition on EVERY path: success Complete; non-recoverable Complete + Terminate 400; recoverable Dead-letter (reason + description <= 3700) + Terminate mapped code. MaxDeliveryCount is 2 - be explicit. Session queues settle with completeMessageInSession / deadLetterMessageInSession (catalog op.serviceBus.completeMessageInSession). _(profile A)_
- **ERR-05** `must` - Recoverable detection (company standard): the root-cause failure's outputs.statusCode is one of 401, 429, 500, 502, 503, 504 -> recoverable (Dead-letter). Everything else is non-recoverable (Complete): 400/403/404/405 and other 4xx, failures without a statusCode (transform, schema, expression, validation) and business errors such as no receiver. Compare as strings: contains(createArray('401','429','500','502','503','504'), string(coalesce(body('Format_Errors')?[0]?['errorResult']?['outputs']?['statusCode'], ''))). 408 (request timeout) is not in the list (decision 2026-12-01). Never compare the numeric statusCode with a quoted string: equals(500, '500') is false, so a condition written that way never dead-letters. _(profile A)_
- **ERR-06** `must` - Terminate in Catch waits for the error logger [SUCCEEDED, FAILED, TIMEDOUT] and the condition [all four]; code = coalesce(statusCode, 500); message = errorDetails JSON. _(profile A)_
- **ERR-07** `must` - Each logger call is followed by Handle_Logger_Function_Error-<Stage> (Compose 'Terminator', runAfter logger [FAILED, TIMEDOUT]); business actions runAfter the previous business action, never the logger or its Handle_Logger_Function_Error-* Compose (which is SKIPPED on a normal run). Logger calls run in parallel with the business flow (LOG-14). _(profile A)_
- **ERR-08** `must` - Business-error early exit inside Try: Complete -> Logger(Error) -> Terminate, each downstream runAfter all statuses. _(profile A)_
- **ERR-09** `must` - HTTP profile: the Catch answers the caller (Response 500 {error, runId}) or fails the run visibly; listen for [FAILED, TIMEDOUT]. _(profile B)_
- **ERR-10** `mustNot` - Return result('Scope-Try') to external callers (acceptable only between internal child -> parent calls). _(profile B)_
- **ERR-11** `must` - Orchestrators do not fail on the first child error: runAfter [Succeeded, Failed, TimedOut], branch on statusCode, append {id, stage, details} to errors, answer 502 with results + errors. _(profile B)_
- **ERR-12** `must` - Fire-and-forget/scheduled workers end the Catch with Terminate Failed or Response 500 (LeanIX Catch does neither today). _(profile B)_
- **ERR-13** `must` - A Catch must listen for failure: review every Catch runAfter (wf-leanix-syncall-recurring listens on SUCCEEDED). _(profile B)_

## Contract (capability routing)

- Provides: `pattern:try-catch`
- Modes: create

## Checklist

- [ ] **ERR-CL-1** Try/Catch named exactly (A: Try/Catch, B: Scope-Try/Scope-Catch); Catch runAfter [FAILED, TIMEDOUT]
- [ ] **ERR-CL-2** Filter excludes logger + cascade errors
- [ ] **ERR-CL-3** Recoverable/non-recoverable condition present (A) / status-code classification (B)
- [ ] **ERR-CL-4** Every path resolves the SB lock (A) / responds (B)
- [ ] **ERR-CL-5** Catch ends with Terminate Failed (errorDetails) or a Response

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - ERR-DT-retry Retry policy per action; ERR-DT-runAfter runAfter semantics
- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.errorHandling.profileA`, `pattern.errorHandling.httpProfile`, `pattern.catchErrorFilter`, `pattern.terminateInCatch`, `pattern.sbDisposition`, `pattern.loggerIsolation`, `pattern.businessErrorEarlyExit`, `setting.retryPolicy`, `setting.runAfter`, `cond.pattern.recoverableError`, `finding.F-002`, `finding.F-003`, `finding.F-004`, `finding.F-005`, `finding.F-014`, `finding.F-024`.

## Related skills

`logicapps-conditions`, `standards-logging`, `logicapps-actions-connector`, `logicapps-http-api`, `logicapps-catalog`

## Next

`standards-logging`

Machine-readable rules: `assets/rules.json`.

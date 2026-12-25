---
name: logicapps-triggers
description: "How to define every kind of Logic App Standard trigger in this project - Service Bus peek-lock queue (project default) and batch (Foreach per message with per-item Scope), Service Bus session queue, Service Bus topic subscription, HTTP Request (secured through APIM, callback URL never exposed), Recurrence, SFTP file trigger - with splitOn, concurrency (1-30 central pipeline gate, at most host.json MaximumRunConcurrency), trigger conditions and settings rules. Use when creating or changing a workflow trigger."
metadata:
  title: "Triggers"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-triggers"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Triggers

How to define every trigger: Service Bus peek-lock queue (Profile A default), batch, topic subscription, HTTP Request (Profile B), Recurrence, SFTP file trigger, with splitOn, concurrency, trigger conditions and settings rules. Exact shapes: catalog triggers.json.

## When to use

- Creating or changing a workflow trigger

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TRG-01** `must` - Exactly one trigger under definition.triggers.
- **TRG-02** `must` - Peek-lock queue/topic trigger: splitOn @triggerOutputs()?['body'] (one run per message) unless it is a batch trigger (maxMessageCount, UNVERIFIED parameter). _(profile A)_
- **TRG-03** `must` - concurrency.runs <= host.json Runtime.Trigger.MaximumRunConcurrency; default 5 for Service Bus triggers (company default), 1 when ordering matters; always within 1-30 (TRG-16). _(profile A)_
- **TRG-04** `must` - Queue LockDuration > worst-case run time; pair with Complete/Dead-letter on all paths. _(profile A)_
- **TRG-05** `must` - Batch trigger: Foreach with repetitions = downstream limit, per-item Scope with its own try/catch, settle every message individually with its own lockToken; one bad message must not fail the batch; LockDuration > whole batch; batch size and concurrency in app settings. _(profile A)_
- **TRG-06** `must` - Topic subscription: complete via completeTopicMessageV2, dead-letter via deadLetterTopicMessageV2 (topicName, subscriptionName, lockToken). _(profile A)_
- **TRG-07** `must` - HTTP Request: a Response on every path (success and Catch); without it the caller times out.
- **TRG-08** `must` - HTTP Request: supply a schema whenever triggerBody() is read (nullable optionals ["type","null"], 'any type' {} for scalar-or-array inputs, enum/minimum for fixed vocabularies, required only for fields the workflow cannot default). The query-string-only read API may omit it.
- **TRG-09** `must` - Secure HTTP triggers through APIM; never expose or commit the callback URL/SAS sig.
- **TRG-10** `must` - Recurrence: always timeZone (UTC) and concurrency runs 1 (recommended by the company standard; another value needs a recorded reason and idempotent processing).
- **TRG-11** `must` - Recurrence trigger name and recurrence block must agree (Recurrence_30_min with frequency Hour = every 30 HOURS - finding F-001); the validator warns.
- **TRG-12** `should` - Prefer poll-and-process: Recurrence -> list -> Foreach; Profile B parent is only a clock that fans out to children with Wait stagger (P14).
- **TRG-13** `must` - SFTP trigger: confirm operationId (whenFilesAreAdded vs whenFilesAreAddedOrModified) for the installed bundle, then getFileContent.
- **TRG-14** `should` - Prefer trigger conditions over an early Terminate when skipped items must not create failed runs - but a peek-lock message filtered out stays locked until expiry.
- **TRG-15** `must` - Session-enabled queue: trigger onSingleNewMessageFromQueueSession (ServiceProvider, kind Polling, recurrence e.g. 5 s, no splitOn - one message per run); settle with completeMessageInSession / deadLetterMessageInSession, never the non-session V2 operations. Catalog trigger.serviceBus.queueSession.
- **TRG-16** `must` - Every Service Bus trigger (queue, session, topic) and every Recurrence trigger sets runtimeConfiguration.concurrency.runs to a whole number from 1 to 30; when maximumWaitingRuns is set it is at least 1. The central release pipeline rejects the deployment otherwise (an approved per-asset exception list is the only way out), and logicapps-validate reports it as an error. Size the value from the Service Bus trigger reference matrix (API/external I/O low, DB/SAP medium, high-volume events high) - the matrix is a starting point, not fixed values; batch size x processing time stays below the lock duration and processing is idempotent.

## Contract (capability routing)

- Provides: `trigger:request`, `trigger:recurrence`, `trigger:serviceBusQueue`, `trigger:serviceBusTopic`, `trigger:sftpFileAdded`
- Modes: create

## Checklist

- [ ] **TRG-CL-1** Trigger name descriptive, unchanged from connector default where it exists
- [ ] **TRG-CL-2** Queue/topic names come from appsetting
- [ ] **TRG-CL-3** splitOn set for batch-returning triggers
- [ ] **TRG-CL-4** Concurrency <= host.json value and justified
- [ ] **TRG-CL-5** Settings in all env files; queue in all env queue.json
- [ ] **TRG-CL-6** Recurrence name matches cadence; timeZone set
- [ ] **TRG-CL-7** Service Bus / Recurrence trigger concurrency.runs set, 1-30 (TRG-16)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - TRG-DT-choose Which trigger
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `trigger.*`, `setting.splitOn`, `setting.concurrency.trigger`, `setting.triggerConditions`, `finding.F-001`, `finding.F-018`.

## Related skills

`logicapps-error-handling`, `logicapps-actions-connector`, `logicapps-http-api`, `design-integration-patterns`, `quality-performance-limits`, `logicapps-catalog`

## Next

`logicapps-error-handling`, `logicapps-actions-connector`

Machine-readable rules: `assets/rules.json`.

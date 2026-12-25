# Judge rubric - logicapps-triggers

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| TRG-01 | must | Exactly one trigger under definition.triggers. |
| TRG-02 | must | Peek-lock queue/topic trigger: splitOn @triggerOutputs()?['body'] (one run per message) unless it is a batch trigger (maxMessageCount, UNVERIFIED parameter). |
| TRG-03 | must | concurrency.runs <= host.json Runtime.Trigger.MaximumRunConcurrency; default 5 for Service Bus triggers (company default), 1 when ordering matters; always within 1-30 (TRG-16). |
| TRG-04 | must | Queue LockDuration > worst-case run time; pair with Complete/Dead-letter on all paths. |
| TRG-05 | must | Batch trigger: Foreach with repetitions = downstream limit, per-item Scope with its own try/catch, settle every message individually with its own lockToken; one bad message must not fail the batch; LockDuration > whole batch; batch size and concurrency in app settings. |
| TRG-06 | must | Topic subscription: complete via completeTopicMessageV2, dead-letter via deadLetterTopicMessageV2 (topicName, subscriptionName, lockToken). |
| TRG-07 | must | HTTP Request: a Response on every path (success and Catch); without it the caller times out. |
| TRG-08 | must | HTTP Request: supply a schema whenever triggerBody() is read (nullable optionals ["type","null"], 'any type' {} for scalar-or-array inputs, enum/minimum for fixed vocabularies, required only for fields the workflow cannot default). The query-string-only read API may omit it. |
| TRG-09 | must | Secure HTTP triggers through APIM; never expose or commit the callback URL/SAS sig. |
| TRG-10 | must | Recurrence: always timeZone (UTC) and concurrency runs 1 (recommended by the company standard; another value needs a recorded reason and idempotent processing). |
| TRG-11 | must | Recurrence trigger name and recurrence block must agree (Recurrence_30_min with frequency Hour = every 30 HOURS - finding F-001); the validator warns. |
| TRG-13 | must | SFTP trigger: confirm operationId (whenFilesAreAdded vs whenFilesAreAddedOrModified) for the installed bundle, then getFileContent. |
| TRG-15 | must | Session-enabled queue: trigger onSingleNewMessageFromQueueSession (ServiceProvider, kind Polling, recurrence e.g. 5 s, no splitOn - one message per run); settle with completeMessageInSession / deadLetterMessageInSession, never the non-session V2 operations. Catalog trigger.serviceBus.queueSession. |
| TRG-16 | must | Every Service Bus trigger (queue, session, topic) and every Recurrence trigger sets runtimeConfiguration.concurrency.runs to a whole number from 1 to 30; when maximumWaitingRuns is set it is at least 1. The central release pipeline rejects the deployment otherwise (an approved per-asset exception list is the only way out), and logicapps-validate reports it as an error. Size the value from the Service Bus trigger reference matrix (API/external I/O low, DB/SAP medium, high-volume events high) - the matrix is a starting point, not fixed values; batch size x processing time stays below the lock duration and processing is idempotent. |

## NFR criteria

| NFR | Check |
|---|---|
| PERF-01 | see skill quality-judging NFR catalogue |
| SEC-01 | see skill quality-judging NFR catalogue |
| SEC-02 | see skill quality-judging NFR catalogue |

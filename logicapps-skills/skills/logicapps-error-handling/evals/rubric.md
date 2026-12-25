# Judge rubric - logicapps-error-handling

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| ERR-01 | must | Architecture (A): Initialize_variables -> Try (logger start, business, Complete, logger success) -> Catch runAfter Try [FAILED, TIMEDOUT] (Filter_Try_Scope_Errors, Format_Error_Message, error logger, Condition-Check_Reco |
| ERR-02 | must | Include SKIPPED when a predecessor may be skipped; Catch steps that must run even when a previous Catch step failed list all four statuses. |
| ERR-03 | must | Catch filter excludes logger failures and 'No dependent actions succeeded' cascades; body('Format_Error_Message')?[0] is the root cause; result('Try') lists only direct children. |
| ERR-04 | must | Service Bus disposition on EVERY path: success Complete; non-recoverable Complete + Terminate 400; recoverable Dead-letter (reason + description <= 3700) + Terminate mapped code. MaxDeliveryCount is 2 - be explicit. |
| ERR-05 | must | Non-recoverable detection: statusCode 400, or code / error.code / error.error.code contains 'badrequest', or failed action name contains 'transform'. |
| ERR-06 | must | Terminate in Catch waits for the error logger [SUCCEEDED, FAILED, TIMEDOUT] and the condition [all four]; code = coalesce(statusCode, 500); message = errorDetails JSON. |
| ERR-07 | must | Each logger call is followed by Handle_Logger_Function_Error-<Stage> (Compose 'Terminator', runAfter logger [FAILED, TIMEDOUT]); business actions runAfter the previous business action, never the logger. |
| ERR-08 | must | Business-error early exit inside Try: Complete -> Logger(Error) -> Terminate, each downstream runAfter all statuses. |
| ERR-09 | must | HTTP profile: the Catch answers the caller (Response 500 {error, runId}) or fails the run visibly; listen for [FAILED, TIMEDOUT]. |
| ERR-10 | mustNot | Return result('Scope-Try') to external callers (acceptable only between internal child -> parent calls). |
| ERR-11 | must | Orchestrators do not fail on the first child error: runAfter [Succeeded, Failed, TimedOut], branch on statusCode, append {id, stage, details} to errors, answer 502 with results + errors. |
| ERR-12 | must | Fire-and-forget/scheduled workers end the Catch with Terminate Failed or Response 500 (LeanIX Catch does neither today). |
| ERR-13 | must | A Catch must listen for failure: review every Catch runAfter (wf-leanix-syncall-recurring listens on SUCCEEDED). |

## NFR criteria

| NFR | Check |
|---|---|
| OBS-01 | see skill quality-judging NFR catalogue |
| REL-01 | see skill quality-judging NFR catalogue |
| SEC-01 | see skill quality-judging NFR catalogue |

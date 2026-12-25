<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Error Handling - notes

## Error Handling

Load `standards-project` first. Reference: `Try`, `Catch`, `Handle_Logger_Function_Error-*`, `Terminate-Missing_Receivers_Details` in `wf-SolacetoMarsSFTP-BillingDocument/workflow.json` - copy, don't reinvent.

## Catch: filter the real error

> `result('Try')` lists only direct children of `Try`. A failure inside a nested `If`/`Foreach` shows as that container failing; the real error is in the nested entry. Keep error-prone actions at `Try` top level when you need precise root cause, or add a `Filter` for nested containers (`result('Nested_Scope')`).

## HTTP profile (StarterKit; `logicapps-http-api`)

- Orchestrators do not fail on the first child error: call the child (`Workflow`) with `runAfter [Succeeded, Failed, TimedOut]`, test `outputs('Call')?['statusCode']`, append `{ id, stage, details }` to an `errors` array, answer `502` with `results` + `errors` when any item failed (`wf-ado-status-master`).

- A Catch must listen for failure. `wf-leanix-syncall-recurring` has `Scope-Catch` with `runAfter Scope-Try: [SUCCEEDED]`, i.e. it runs only when everything worked. Review every Catch `runAfter`.

## Retry policy

| Profile B `Http` GET (LeanIX), `ApiConnection` (ADO reads), `sql`/Cosmos reads | currently `{"type":"none"}` everywhere; idempotent reads should use `fixed` 3 x `PT10S` with `httpStatusCodes`; writes (insert/update/upload) may stay `none` if the whole run is re-runnable (D-n) |

## Service Bus message disposition matrix (EVERY path)

Recoverable detection (copy from `Condition-Check_Recoverable_Error`; company standard): the root-cause failure's outputs.statusCode is one of 401, 429, 500, 502, 503, 504 -> recoverable (Dead-letter). Everything else is non-recoverable (Complete): 400/403/404/405 and other 4xx, failures without a statusCode (transform, schema, expression, validation) and business errors such as no receiver. Compare as strings: contains(createArray('401','429','500','502','503','504'), string(coalesce(body('Format_Errors')?[0]?['errorResult']?['outputs']?['statusCode'], ''))).

## Company reference builds

Evidence for the Format_Errors name, the recoverable status list and 5 x PT10S business retry: reference builds P2F (LLD AIS I004405A/I004406A/I004408A/I004409A/I005381A/I005383A) and SF (LLD AIS MST 101 Customer Account), company-inputs/reference-builds, reviewed 2026-12-01. Deviations seen in those builds that must NOT be copied: client_secret written into an Http body, an empty Ocp-Apim-Subscription-Key, a workflow without Catch, logger calls without a Handle_Logger_Function_Error-* isolation step.

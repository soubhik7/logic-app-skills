# SP-20261201-company-reference-builds

| Field | Value |
|---|---|
| Type | AMEND (+ NEW patterns) |
| Version | 4.0.0 (breaking: ERR-05 semantics, Catch action rename) |
| Status | pending owner review |
| Evidence | `company-inputs/reference-builds/_template/P2F` and `.../SF` (LLDs + exported workflow.json, redacted) |
| Decided by | user, 2026-12-01 (choices recorded below) |

## Problem

The skills were compared with two sets of production builds and their LLDs:

- **P2F** - LLD AIS I004405A, I004409A, I004408A, I004406A, I005383A, I005381A (Intercompany, v0.5/0.6); workflows wf-FMtoSB-Publish, wf-SBtoSolaceSourcing-Publish, wf-SendPOtoBiztalk, wf-BizTalktoSB-Publish, wf-s4-1nav-intercompany-desadv, wf-s4torclms-materialmaster-sys, wf-s4torclms-processorder-sys.
- **SF** - LLD AIS MST 101 Customer Account (Batch 1); workflows wf-Solace2Salesforce-Account-Receive, wf-Solace2Salesforce-Account-Process.

What already matches: Try/Catch with Catch runAfter [FAILED, TIMEDOUT], Filter_Try_Scope_Errors + Select, Common Logger via `loggerApimURL` / `loggerApim_subscriptionKey`, the 21 standard flat logger keys (present in all 26 logger calls), `LoggingData` variable, peek-lock + splitOn, dead-letter vs complete, Terminate Failed.

## Changes (accepted)

| # | Finding | Evidence | Change |
|---|---|---|---|
| 1 | LLDs say "logged in Datadog"; every build calls the Common Logger (which forwards to Datadog). DDG-01 would have produced direct Datadog intake calls. | P2F LLD s.19, SF LLD s.14; 26/26 logger calls use `loggerApimURL`; asset `asset.mars-global-logger-incidents` | LLD "Datadog" = `standards-logging`; `standards-logging-datadog` only for an explicit Brief decision |
| 2 | Business API retry is 5 x 10 s | P2F LLD s.19 ("retried 5 times, 10 sec each interval"); wf-SendPOtoBiztalk#Lookup_Response_for_BizTalk_Routing_Codes | Profile A business Http `fixed 5 x PT10S` (STD-10, ERR-DT-retry, catalog, generator) |
| 3 | Catch Select is named `Format_Errors` | 9/9 workflows with a Catch | Rename `Format_Error_Message` -> `Format_Errors` |
| 4 | Recoverable = 401/408/429/5xx, everything else completed | wf-SBtoSolaceSourcing-Publish, wf-SendPOtoBiztalk, wf-s4-1nav-intercompany-desadv (`Condition_Mark_message_complete`), wf-Solace2Salesforce-Account-Process (`Check_if_Reprocessing_Required`) | ERR-05 rewritten; generator branches swapped |
| 5 | Missing patterns | SF Process (session trigger + session settle), P2F SBtoSolaceSourcing (Solace REST publish, BAI lookups/asObject) | TRG-15, CON-13, CON-14; catalog entries `trigger.serviceBus.queueSession`, `op.serviceBus.completeMessageInSession`, `op.serviceBus.deadLetterMessageInSession`, `pattern.solace.restPublish`, `pattern.baiLookup.asObject` |

## Kept (builds inconsistent - the skill stays the standard)

| Topic | Skill | Builds |
|---|---|---|
| Logger retry | none | 16 default, 8 fixed 5 x PT10S, 7 none |
| Logger isolation | Handle_Logger_Function_Error-* after every logger | 13/26 none; others Terminator-*, Set_Terminator..., Terminate |
| `message` field | base64 with null guard | raw content in 6 different forms |
| TerminalState / DeliveryStatus | InProgress/Completed/Error, Received/Delivered/Failed | Initiated, Processing, Consumed, Successful, Transformed ... |

## Do not copy (found in the builds)

- `client_secret` written into an Http body (wf-s4torclms-materialmaster-sys, wf-s4torclms-processorder-sys) - must be a Key Vault reference.
- Empty `Ocp-Apim-Subscription-Key` (wf-s4torclms-processorder-sys).
- No Catch scope (wf-s4torclms-materialmaster-sys).
- Solace publish retrying on 400 (wf-SBtoSolaceSourcing-Publish).
- Duplicated status-code checks in the recoverable condition (wf-SBtoSolaceSourcing-Publish).

## Follow-up for owners

- Shared assets `asset.solace-rest-api` and `asset.bai-enterprise-lookup` are still `proposed` with TODOs. The builds confirm: Solace settings `SolaceEndpointBaseURL`, `SolaceEndpointBaseURLForTestRouting`, `SolaceUsername`, `SolacePassword`, headers `Solace-User-Property-x-*` and `Solace-DMQ-Eligible`; lookup route `GET <SqlApiEndpoint>/lookups/asObject?tables=...` with `sqlapi_subscriptionKey`, response `lookupsAsObjectResponse.lookups[<table>][<key>].value1`. Update the entries through `Add-AssetKnowledge.ps1` (assets.json is not edited by hand).
- Golden cases I002659A / I003797 were generated before this change: re-run `Invoke-SkillsEval.ps1`, review, then `-UpdateBaseline`.
- The P2F/SF builds cannot become golden cases yet: no connections.json / settings / host.json, the two s4torclms files are not valid JSON after redaction, wf-s4-1nav-intercompany-desadv is truncated (actions without inputs).

## Risk

Under 3.0.0 everything except 400 / badrequest / transform was dead-lettered. Under 4.0.0 two groups are now **completed** (message removed) instead of dead-lettered:

1. 4xx other than 400: 403, 404, 405, 409, 422 ...
2. Failures with **no HTTP statusCode** that are not transforms - expression errors, and possibly connector outages (Service Bus send, SFTP) if those failures carry no `outputs.statusCode`. This is what the reference builds do, but it means a connector outage could drop the message instead of keeping it in the DLQ. **Verify** what `outputs.statusCode` a failed ServiceProvider action returns before release; if it is empty, add "failed action type ServiceProvider/ApiConnection without statusCode -> recoverable" to ERR-05.

Review the DLQ handling expectations with operations before release.

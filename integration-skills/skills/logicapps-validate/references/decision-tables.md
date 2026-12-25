<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Validate - decision tables

## VAL-DT-errors - Errors

| check |
|---|
| invalid JSON |
| missing top-level Try/Catch (or Scope-Try/Scope-Catch); HTTP workflow may answer from a top-level Response (warning) |
| Catch not runAfter Try with FAILED (TIMEDOUT missing = error for non-HTTP, warning for HTTP) |
| Catch without Terminate (HTTP workflows may end with a Response) |
| HTTP-triggered workflow without any Response |
| Workflow action whose child folder/workflow.json does not exist |
| not exactly one trigger; peek-lock trigger without splitOn (or maxMessageCount) |
| duplicate action names; name > 80 chars; runAfter to a non-sibling or bad status |
| InitializeVariable not top-level; undeclared variables used/set |
| body()/outputs()/result()/actions() referencing unknown actions |
| Http without retryPolicy, hard-coded URI, literal key/authorization/secret header |
| unknown ServiceProvider connection names; Until without limits |
| Xslt/Liquid map missing in Artifacts/Maps |
| appsetting() missing in ANY env file; setting-key drift; secret-like settings not Key Vault refs; connections.json using undefined settings |
| unknown action/trigger type or invalid Liquid kind (registry) |
| runAfter cycle among sibling actions (B-406) |
| more than one action with no runAfter in the same sibling set/branch (B-412 - ambiguous/disconnected scope start, the usual signature of hallucinated wiring) |
| expression parse (B-407): unbalanced quotes/parens/brackets, unterminated @{...}, function name not in verified-registry.json expressionFunctions |
| traceability (B-409, only with -Spec <workflow-spec.json>): a spec step id with no action in any workflow.json and not marked outOfScope |
| Service Bus or Recurrence trigger without runtimeConfiguration.concurrency.runs, or runs not a whole number 1-30; maximumWaitingRuns < 1 (central pipeline gate, TRG-16) |
| platform runtime setting (AzureWebJobsStorage, FUNCTIONS_*, WEBSITE_CONTENT*, APP_KIND, logging/sampling overrides ... CFG-13) in any per-environment settings file |

## VAL-DT-warnings - Warnings

| check |
|---|
| UNVERIFIED/UNKNOWN ServiceProvider operations, action types, Liquid kinds, trigger parameters (maxMessageCount) |
| Recurrence name/cadence mismatch or no timeZone |
| ApiConnection referenceName not under managedApiConnections |
| literal containerName/databaseId/containerId/tableName/queueName parameters |
| Foreach not coalesced; If without else; Switch without default |
| Xslt/Liquid action not named *Transform*; literal URLs; folder name pattern |
| Recurrence concurrency runs other than 1; other WEBSITE_* settings in a settings file (CFG-12); more than 15 workflows in one Logic App (LBO-14 exception record) |

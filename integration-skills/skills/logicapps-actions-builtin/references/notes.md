<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Built-in Actions (copy-paste catalogue) - notes

## Variables

Object variable values are written as a JSON object whose leaf strings use `"@{...}"` interpolation (see `Set_SourceData`, `Set_LoggingData` in the reference workflow). Read with `variables('SourceData').field` or `variables('SourceData')?['field']`.

## Compose

Use to hold intermediate values/debug. `Compose` with `inputs: "Terminator"` is the project's "swallow logger failure" marker (`Handle_Logger_Function_Error-*`). Read via `outputs('Compose_X')`.

## Http (REST call) — project standard

- Response: `body('Name')`, `outputs('Name')?['statusCode']`, `outputs('Name')?['headers']`.

- Any non-2xx fails the action -> falls to `Catch`. Do not add manual status checks unless a specific status (e.g. 404) is an accepted business outcome; then use `runAfter: ["SUCCEEDED","FAILED"]` + condition on `outputs(...)?['statusCode']`.

- Auth by APIM subscription key header; for Entra use `"authentication": {"type":"ManagedServiceIdentity","audience":"..."}`.

## ParseJson

Gives typed tokens (`body('Parse_Payload')?['billingDocumentNumber']`). Schema failure => action fails (BadRequest-class). Keep schema loose (no `required`) when upstream is unreliable; validate with a Condition instead so you can log a business error.

## Terminate

- `runStatus`: `Failed | Cancelled | Succeeded`. In Catch always `Failed` so monitoring sees the failure (a Catch that succeeds hides errors).

## Verified in the StarterKit app

- `Workflow`: `host.workflow.id` is the child's folder name (`wf-ado-ir-fetch`); `body` is optional (`wf-leanix-syncall-recurring` calls children with none). Read `outputs('Call')?['statusCode']` and `body('Call')`; give the following `If`/action `runAfter [Succeeded, Failed, TimedOut]` when the parent must continue after a child error (`logicapps-http-api`).

- `Response` with only `statusCode: 200` (no body) is accepted for fire-and-forget workers; give callers a body when they need to know what happened.

- `Http` GET with `runtimeConfiguration.contentTransfer.transferMode = Chunked` and `Authorization: "Basic @{appsetting('…')}"` (LeanIX); the secret must be a Key Vault reference.

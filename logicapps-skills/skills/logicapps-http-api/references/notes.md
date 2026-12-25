<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# HTTP-triggered API / orchestrator workflows - notes

## 1. Skeleton (every HTTP workflow)

- Trigger `When_an_HTTP_request_is_received` (`Request`, `Http`). Child workflows and orchestrator inputs carry a JSON `schema` with `required`; the public read API has none and reads `triggerOutputs()?['queries']['…']`.

- Catch body: always `runId` = `@workflow()?['run']?['name']`. For callers outside the platform return only the generic message + `runId`; `details: @result('Scope-Try')` (used by the internal ADO children) leaks action names/payload fragments and is acceptable only between internal workflows.

## 2. Query-parameter operations (read API)

An empty `op` builds `'||'`, which already fails the `contains`; the extra `not(equals(op,''))` is belt-and-braces. `else` returns `400` with a message naming the allowed values. Whitelist by delimiter-wrapped `contains` (see `logicapps-conditions`) instead of a Switch when the branches are identical.

## 3. Stored-procedure-backed responses

`executeStoredProcedure` (`storedProcedureName`, `storedProcedureParameters`) -> `Compose_result_sets` (`coalesce(body(sp)?['resultSets'], body(sp)?['ResultSets'], body(sp))`) -> `Compose_row` (first row; unwrap one nested array level) -> `Response` with `statusCode: @int(coalesce(row.status_code, 500))` and `body: @json(coalesce(row.body, '{"error":"Empty result from stored procedure"}'))`. The procedure owns status and body JSON, so the contract lives in one place (document it in the OpenAPI file). Settings like the approved status name use `if(empty(appsetting('x')), '<default>', appsetting('x'))`.

## 4. Fronting with APIM (never expose the callback URL)

`apim/policy-api.xml`: `validate-jwt` (tenant, audience, required role claim) -> delete inbound `Authorization` -> `set-backend-service` from a named value -> `rewrite-uri` to `/api/<workflow>/triggers/When_an_HTTP_request_is_received/invoke` -> set `api-version`, `sp`, `sv`, `sig` (named value, Key Vault backed) -> delete caller-supplied `op` (each APIM operation pins its own) -> outbound delete `x-ms-workflow-run-id` / `x-ms-workflow-system-id`. Deploy with `apim/deploy-dev.ps1`; the `sig` rotates with the trigger key. Cross-reference `logicapps-sync-proxy`, `quality-security-review`.

## 5. Orchestrator with child workflows (`wf-ado-status-master`)

2. Zip parallel lists into entries with `Select` over `range(0, length(list))` and `list[item()]` (guard `less(item(), length(other))`).

3. Phase A `Foreach` (`repetitions: 5`): inside a `Scope_<unit>` call child (`Workflow`), `runAfter [Succeeded, Failed, TimedOut]`, then `If outputs('Call')?['statusCode'] = 200` -> next stage, else `AppendToArrayVariable errors { id, stage, details }`. A sibling `Append_error_unexpected` (`runAfter` Scope Failed/TimedOut, details `result('Scope_<unit>')`) catches anything else.

6. Build derived objects with chained `Compose` + `setProperty(...)` (each step conditional on the optional input) instead of many variables.

Rules: Phase A appends to shared arrays from a parallel loop (`repetitions: 5`), which `logicapps-loops` treats as a race. The flow tolerates it only because every entry is keyed (`index`) and looked up later with `Query` (order is irrelevant); atomicity of concurrent `AppendToArrayVariable` is UNVERIFIED, so prefer `repetitions: 1` unless entries are keyed like this.

## 6. Status-code convention

`200` ok, `202` accepted async, `400` bad operation/input, `422` valid request but nothing to process, `500` unexpected (Catch), `502` partial failure of downstream/children. Child workflows reply with the same codes so the parent can branch on `statusCode`.

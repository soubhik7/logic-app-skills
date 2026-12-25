<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM Policy Library (inbound guards, JWT/scope, rate limit, rewrite to Logic App trigger) - decision tables

## APIM-DT-order - Inbound policy order (operation scope)

| pos | policy | why |
|---|---|---|
| 1 | <base /> | inherit the API-level size and rate limits first |
| 2 | request guard: query guard (GET/DELETE) or body guard (POST/PUT/PATCH) | reject malformed calls before spending JWT or backend work; return 400 with a list of errors |
| 3 | validate-jwt (Authorization, Bearer, expiration required) | 401 on a bad token |
| 4 | scope check on claim scp | 401 with 'The Scope is invalid'; one named value per action (read / write) |
| 5 | set-backend-service to the Logic App base URL named value | environment specific, never literal |
| 6 | rewrite-uri to triggers/<TriggerName>/invoke with api-version, sp, sv, sig | the trigger name must equal the name in workflow.json; sig from a Key Vault named value |
| 7 | set-header Authorization exists-action delete | the consumer token must not reach the Logic App |

## APIM-DT-guard - Which guard for which operation

| operation | guard |
|---|---|
| GET / DELETE with query parameters | query guard: required, optional, unexpected parameter, empty value -> 400 { errors: [...] } |
| GET with path key only | query guard with both lists empty (rejects any query string) - keep the path key out of the lists |
| POST / PUT / PATCH with JSON body | body guard: Content-Type must be application/json, body must be non-empty; schema validation stays in the Logic App request trigger schema (or validate-content if the LLD asks for it in APIM) |
| POST with large file or batch | body guard + API-level size limit from the LLD volumetrics |

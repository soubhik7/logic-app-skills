<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config) - decision tables

## APIM-DT-operation - Operation shape -> guard and policy

| operation | guard | workflow |
|---|---|---|
| GET /resource?key=value | query guard (required/optional lists) | HTTP workflow with query-parameter operation (logicapps-http-api) |
| GET /resource/{id} | query guard with empty lists | same; id is a path parameter in Swagger and forwarded by the workflow trigger relativePath if used |
| POST /resource (JSON) | body guard | Request trigger with schema; respond 202 for async hand-off to a queue, 200 for sync |
| POST, async to Service Bus | body guard + size limit from volumetrics | wf-<Source>To<Target>-Publish style: validate, send to queue, Response 202 |

## APIM-DT-named-values - Named values per API

| name | content | keyvaultflag |
|---|---|---|
| <ShortAssetName>-AIS-BTP-BaseURL | Logic App base URL for the environment | N |
| <ShortAssetName>-max-request-size-bytes / -rate-limit-calls / -rate-limit-period | from LLD volumetrics; template defaults 1048576 / 100 / 60 are ASSUMED-DEFAULT | N |
| <Consumer>-<idp>-issuer / -audience | consumer identity provider | N |
| <consumer>-<action>-scope | space separated scopes per action (read, write) | N |
| <wf-folder>-sig | Logic App trigger SAS signature, one per workflow | Y in every environment (Key Vault secret NAME only) |

## APIM-DT-check - Consistency check before Gate B

| check | fail |
|---|---|
| operationId in Swagger has a policy file and an APIM_Operations.json entry | missing file or entry |
| each {{name}} in policies exists in NamedValues of all five environments | named value missing |
| trigger name in rewrite-uri equals the workflow.json trigger | mismatch (case sensitive) |
| policy XML loads with [xml] | not well formed |
| no literal sig, key, password, tenant id or backend URL in any file | APIMA-01 violation |

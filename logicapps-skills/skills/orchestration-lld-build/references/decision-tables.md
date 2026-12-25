<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Build Orchestrator (LLD -> new workflows and artifacts, create mode) - decision tables

## LBO-DT-mode - Target state -> action

| state | action |
|---|---|
| No workflow/artifact with the LLD name exists in targetRoot | create (this skill) |
| Workflow folder exists | STOP for that artifact; report 'exists - update mode not available'; continue with the other artifacts only if the user agrees |
| docs/integrations/<id>/solution.json exists with the same LLD hash | resume at the recorded step |
| solution.json exists with a different LLD hash | STOP; LLD revised -> update mode (not available); ask the user |

## LBO-DT-sections - LLD section -> solution/workflow spec field

| lld | spec |
|---|---|
| Header / change history | solution.id, solution.name, solution.lld.version |
| Technical scope (source/target, protocol, format, criticality) | trigger.type, connections, transform artifacts, NFR notes |
| Integration component table (Logic App, workflows, Service Bus, Key Vault, APIM, DB) | artifacts[] with names verbatim; logicAppName; workflows[].name; servicebus-entity / apim-api / sql-script artifacts |
| Data flow numbered steps | workflow steps in order; step.id = LLD step number; artifact.lldRefs |
| Connectivity details per environment | settingDefaults + settingOverrides per env (names of endpoints, never secrets) |
| Authentication / security / Key Vault | secretSettings, provisioning[keyVaultSecret], connection auth; PGP/crypto -> capability:pgp-encrypt-decrypt |
| Logging and exception handling | logging.sink commonLogger (an LLD that says 'Datadog' = commonLogger; capability pattern:logging-datadog only when the Brief decides a direct Datadog call), error matrix -> retry / dead-letter / non-retryable notes |
| Data mapping / sample payloads | liquid-map / xslt-map artifacts with details; missing sheet or samples -> openQuestions |
| DB configuration / lookup tables | sql-script artifact or lookup API call step |
| Volumetrics | trigger.concurrency, batching, performance notes (quality-performance-limits) |
| Test section | integration-tests artifact |
| Empty, 'TBD' or 'NA' sections; open topics | openQuestions with proposedDefault; NA -> no artifact |

## LBO-DT-build - Artifact type -> how it is built

| type | how |
|---|---|
| logicapp-project | logicapps-workflow-generator entrypoint (skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 -SpecFile <workflowSpec>) -> src/<project>/; refine with pattern skills; validate |
| liquid-map / xslt-map | logicapps-transform-liquid / logicapps-transform-xslt from the mapping spec; map name = the name the workflow step references |
| custom-code-function | logicapps-transform-custom-code; capability:pgp-encrypt-decrypt has no skill -> gap intake (existing shared asset / new asset / stub) |
| any artifact with reuseAsset | Not built; workflow step from the asset's workflowStep / invocation (standards-shared-assets) |
| servicebus-entity | logicapps-settings-connections (queue.json, routing data) |
| unit-tests | logicapps-unit-testing after the workflows and maps validate (case matrix first, then tests; build/run honestly) |
| integration-tests | quality-traceability-testing after the workflows validate |
| pipeline | platform-cicd-deployment |
| apim-api | apim-api-design (manual, follow skill; policies from apim-policies) after the logicapp-project artifact exists so trigger names are known |
| sql-script | platform-sql-script (manual, follow skill): idempotent create scripts from the LLD DB section; never executed |
| function-app | functions-app (manual, follow skill); only when LBO-DT-artifact selects a Function App |
| infra-bicep | platform-infra-bicep (manual, follow skill); replaces the manual provisioning list for Service Bus entities, secret names and RBAC |
| shared-workflow | logicapps-shared-workflow (manual, follow skill); build once, register as a shared asset proposal, callers use a workflow step |

## LBO-DT-artifact - LLD need -> Azure artifact (state the reason in CAPABILITY-MAP.md; override with artifact.placementReason)

| need | target | choose when |
|---|---|---|
| Orchestration, routing, retries, connector calls | Logic App Standard workflow (logicapp-project) | Always the default for message flow |
| Declarative JSON/text or XML mapping | Map in the Logic App (liquid-map / xslt-map) | Field-to-field mapping; no regex/crypto/binary |
| Code the expressions and maps cannot express, used by this Logic App only | Local custom function (custom-code-function) | Small, single consumer |
| Code shared by several integrations, own scaling/identity/release, or heavy compute | Azure Function App (function-app) | Two or more callers, or limits of a local function exceeded (functions-app FA-DT-choice) |
| Same steps in two or more workflows | Shared child workflow (shared-workflow) | Reuse inside the Logic App estate; register as an asset |
| A consumer calls the integration over HTTP | API Management front door (apim-api) | Auth, throttling and contract at the edge |
| Queues/topics, secret names, role assignments | Infrastructure as code (infra-bicep, servicebus-entity) | Anything that is provisioned rather than coded |
| An existing approved asset already provides it | Shared component (reuseAsset) | Confirmed in the gap intake; not built |
| Database objects | SQL scripts (sql-script) | LLD section on data model |

## LBO-DT-coverage - Capability status -> action

| status | action |
|---|---|
| COVERED | Build with the listed approved skill, or reuse the approved shared asset if the user confirms |
| PARTIAL | Build with the proposed skill or reuse the user-provided asset; list under UNVERIFIED |
| GAP | Gap intake with the user (existing / new / stub) -> Add-AssetKnowledge.ps1; then reuse, or stub with <TODO:...> and list under UNVERIFIED; never improvise a full implementation |
| GAP with planned asset | Asset requested earlier, not built: stub with <TODO:...>; do not ask again unless the user says it now exists |

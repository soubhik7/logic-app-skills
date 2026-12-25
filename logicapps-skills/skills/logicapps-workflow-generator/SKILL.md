---
name: logicapps-workflow-generator
description: "Generates a complete, deployable Azure Logic Apps Standard project (the Logic App project artifact) from an approved LLD captured as a spec JSON file: validates the spec against workflow-spec.schema.json and stops on errors, picks the profile A/B skeleton from the spec, copies catalog code views verbatim for triggers, actions, connections, host.json and settings, and never invents operationIds or parameter names. Builds Service Bus (queue, topic, session queue), SFTP, recurrence and HTTP request triggers and Solace REST publish steps with the company logging context. Outputs workflow.json, connections.json, host.json, map stubs and five settings files into src/<project-name>/. Use after Gate 3 (Design Brief APPROVED) as a faster alternative to manual scaffolding."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Logic App Workflow Generator (spec → output folder)"
  status: "proposed"
  since: "2.0.0"
  phase: "build"
  source-phase: "generate"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-workflow-generator"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Logic App Workflow Generator (spec → output folder)

Reads a spec JSON (machine form of an approved LLD), draws catalog shapes, and emits a complete Logic App project into src/<project-name>/. Produces workflow.json, connections.json, host.json and five *settings.json files. All unknown tokens written as <TODO:...> placeholders; listed in the generation report.

## When to use

- Design Brief is APPROVED (Gate 3 passed) and the user wants to generate the workflow.json from a spec file
- The user runs skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 and asks the agent to review or fix the output
- You are authoring or validating a spec JSON against workflow-spec.schema.json

## Not for

- Use logicapps-workflow-new for hand-crafting a workflow step by step without a spec file
- Do not run the generator before Gate 3; the spec requires an approved Design Brief

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Inputs

- spec/<project>.spec.json - validated against logicapps-workflow-generator/assets/spec/workflow-spec.schema.json
- logicapps-catalog/assets/catalog/*.json - provides all codeView shapes, operationIds, parameter paths
- logicapps-catalog/assets/index.json - skill + catalog index

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **GEN-01** `mustNot` - Invent any operationId, serviceProviderId, parameter name or endpoint URL. Every shape must trace to a catalog codeView entry or be written as <TODO:...>.
- **GEN-01a** `mustNot` - Write <TODO:...> for a field/header/parameter name or step the LLD already names in its prose (governance-grounding GRD-13); re-read that section of the LLD before defaulting to TODO. <TODO:...> is only for what the LLD, the repo and the catalog all fail to answer.
- **GEN-02** `mustNot` - Generate files before Gate 3 (Design Brief APPROVED) or without a valid spec JSON. Never run in the same turn as user-supplied free-form prose without a spec file.
- **GEN-03** `must` - Every catalog entry used with tier=documentedUnverified or tier=skillGuidance must be listed in GENERATION-REPORT.md under UNVERIFIED.
- **GEN-04** `must` - Secret settings must be emitted as @Microsoft.KeyVault(SecretUri=<TODO:kv-uri>) placeholders; never as literal values or empty strings.
- **GEN-05** `must` - The generation report must include the spec lldRef (traceability) and all <TODO:...> items before claiming the output is ready for review.
- **GEN-06** `must` - runAfter chains: exactly one action in each scope/branch has no runAfter (the scope's actual start, in the order the LLD describes it); every other action runAfter its direct predecessor (or explicit predecessor from the LLD) - never leave runAfter empty on an action just because its exact predecessor is unclear; re-read the LLD's step order for that scope instead. Logger terminators runAfter the logger call only; never create a linear dependency chain that crosses a logger call. Logger Http calls run in parallel with the business flow whenever possible (see LOG-14): they share the runAfter of the business action they log (not an empty runAfter) and nothing business-related runs after them. logicapps-validate enforces this (B-412: more than one rootless action per sibling set is an error) - run it and fix every B-412 before calling the build done, never suppress it.
- **GEN-07** `must` - Logging context (company standard): a chained workflow (Service Bus trigger) reads businessId, messageSchema, businessAppName, prevBusinessAppName, techAppName (-> prevTechAppName), transactionId (-> prevTransactionId), Region, Country, Source, Scope and the correlation id from the incoming message (userProperties / correlationId). The first workflow in a chain (SFTP, recurrence, HTTP) sets them from the LLD (prevBusinessAppName, prevTechAppName, Source, Scope, correlation id rule) and from app settings (currentBusinessAppName, messageSchema). Every workflow takes environment, mediaType and segment from app settings, currentTechAppName from WEBSITE_SITE_NAME and transactionId from the run id. Destination always comes from the LLD. The first workflow lists every LLD value it could not find as <TODO>.
- **GEN-08** `must` - Every Service Bus send and Solace publish carries the logging context on unchanged: SB userProperties as in GEN-DT-steps serviceProvider; Solace headers per the Publishing Application Header Standard (solace-delivery-mode: persistent, solace-dmq-eligible: true, solace-user-property-x-correlation-id, -x-business-id, -x-transaction-id, -x-business-app-name, -x-tech-app-name, -x-message-schema, -x-applicable-business-segment (from the segment app setting, e.g. petc-rc); optional -x-custom-value, -x-file-name, -x-publisher-environment (DEV|QA|PRE-PROD|PROD|DR)). Never build a new correlation id downstream.
- **GEN-09** `must` - One spec and one project folder per Logic App resource; an LLD that names several Logic Apps gets one spec per Logic App (project.logicAppName).
- **GEN-10** `must` - A Liquid/XSLT map that does not exist yet is written as a stub under Artifacts/Maps that fails on purpose (XSLT terminates, Liquid returns a TODO object) and is listed as TODO.
- **GEN-11** `should` - Service Bus triggers default to concurrency 5 (ASSUMED-DEFAULT, reported) and 1 when the LLD needs ordering; kind stays stateful unless the spec says stateless (run history is needed to trace dead-lettered messages).

## Procedure

pre. **Validate the spec against workflow-spec.schema.json. Stop and list errors if invalid.**
1. **Identify profile from spec.project.profile; load the matching skeleton from catalog standard.skeleton.profileA / standard.skeleton.profileB.http**
2. **Build connections.json: for each spec.connections[].catalogId look up catalog connection codeView; substitute displayName; set every parameterValue from @appsetting(); mark missing catalog entries as <TODO:...>**
3. **Build host.json from config.hostJson codeView (verbatim)**
4. **Build five settings files AFTER the workflows: every @appsetting('X') used in connections.json and the workflows (except Azure's WEBSITE_* settings) gets a key in all files; values from spec.project.settingDefaults / settingOverrides, else <TODO:value-for-X>; secretSettings, Sftp username/private key, Solace username/password and names that look like keys/secrets/passwords become @Microsoft.KeyVault(SecretUri=<TODO:...>)**
5. **For each workflow in spec.workflows:**
   - 5a. Scaffold trigger from catalog codeView matching trigger.type (GEN-DT-steps)
   - 5b. Add Initialize_variables block (Profile A: LoggingData, SourceData + spec variables)
   - 5c. Wrap steps in Try / Catch (A) or Scope-Try / Scope-Catch (B) from the skeleton
   - 5d. Profile A + logging.sink=commonLogger: insert Set_SourceData (blank string), Set_LoggingData (context per GEN-07), three logger Http calls + Handle_Logger_Function_Error-* Compose terminators
   - 5e. For each spec.steps[]: map to action by step.kind using GEN-DT-steps; copy codeView from catalog when catalogId is given; fill only VALUES from the spec; mark UNVERIFIED when tier != verifiedInRepo
   - 5f. Profile A + serviceBus trigger: insert Complete after spec.serviceBus.completeAfterStep; insert Dead-letter + Terminate Failed in Catch; follow pattern.sbDisposition
   - 5g. Profile B + HTTP trigger: insert success Response and Catch Response from spec.response; follow pattern.errorHandling.httpProfile
   - 5h. Wire all runAfter chains in sequential order (business actions -> business predecessors; logger terminators from logger only; first action = {}); put every logger Http call in parallel with the business flow (LOG-14)
   - 5i. Write src/<project.name>/<wf-name>/workflow.json (4-space indent, key order: type, inputs, runAfter, runtimeConfiguration)
6. **Build GENERATION-REPORT.md: list every <TODO:...> placeholder, every ASSUMED-DEFAULT, every UNVERIFIED catalog tier, and the spec lldRef for traceability**
7. **Prompt the user to run logicapps-validate on the src/<project.name>/ folder, then quality-security-review**

## Outputs

- `src/<project.name>/` - Root output folder (project repo src/)
- `src/<project.name>/<wf-name>/workflow.json` - One per workflow in the spec
- `src/<project.name>/connections.json` - serviceProviderConnections block from catalog codeViews
- `src/<project.name>/host.json` - Extension bundle (config.hostJson codeView)
- `src/<project.name>/{Dev,QA,Stage,Prod,DR}settings.json` - Five settings files; secret values as @Microsoft.KeyVault(SecretUri=<TODO:...>)
- `src/<project.name>/GENERATION-REPORT.md` - TODO placeholders, ASSUMED-DEFAULT items, UNVERIFIED catalog tiers

## Contract (capability routing)

- Provides: `artifact:logicapp-project`, `trigger:request`, `trigger:recurrence`, `trigger:serviceBusQueue`, `trigger:serviceBusTopic`, `trigger:sftpFileAdded`, `pattern:try-catch`, `pattern:logging-common-logger`, `pattern:settings-keyvault`, `trigger:serviceBusQueueSession`, `connector:solace`
- Modes: create
- Produces: `src/<project.name>/`
- Entrypoint: `skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 -SpecFile <artifact.workflowSpec>`
- Validator: `logicapps-validate/scripts/validate-logicapp.ps1`

## Checklist

- [ ] **GEN-CL-1** spec JSON validates against workflow-spec.schema.json with 0 errors
- [ ] **GEN-CL-2** All shapes traced to catalog codeView; no invented operationIds
- [ ] **GEN-CL-3** GENERATION-REPORT.md present with TODO list, ASSUMED-DEFAULT items, UNVERIFIED catalog entries, lldRef
- [ ] **GEN-CL-4** logicapps-validate passes on src/<project.name>/ folder (0 errors)
- [ ] **GEN-CL-5** User told what to provision (Key Vault secrets, queues, routing rows, RBAC)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - GEN-DT-steps step.kind -> workflow.json action shape; GEN-DT-triggers spec trigger.type -> catalog codeView id
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `standard.skeleton.profileA`, `standard.skeleton.profileB.http`, `trigger.*`, `action.*`, `op.*`, `connection.*`, `config.connectionsJson`, `config.hostJson`, `config.settingsFiles.*`, `pattern.errorHandling.*`, `pattern.loggerIsolation`, `pattern.sbDisposition`, `pattern.logging.commonLogger`.

## Scripts

- `scripts/New-LogicAppFromSpec.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`logicapps-workflow-new`, `orchestration-sdlc`, `design-intake`, `design-lld-authoring`, `logicapps-catalog`, `logicapps-settings-connections`, `logicapps-error-handling`, `standards-logging`, `logicapps-triggers`, `logicapps-validate`, `governance-skill-learning`

## Next

`logicapps-validate`, `quality-security-review`, `quality-code-review`, `quality-traceability-testing`

Machine-readable rules: `assets/rules.json`.

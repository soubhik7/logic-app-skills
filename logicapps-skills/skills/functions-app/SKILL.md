---
name: functions-app
description: "Build a separate Azure Function App project for logic that is shared by several integrations, needs its own identity/scaling, or is too heavy for a local custom function: isolated-worker .NET project, one HTTP-triggered function per operation with a documented request/response contract, managed-identity authentication, settings per environment (names only, secrets as Key Vault references), a Logic App call step (HTTP action with managed identity or the built-in Azure Functions action), and a unit-test scaffold. Use when the LLD or the artifact decision table selects a Function App (artifact:function-app). Create mode only."
metadata:
  title: "Azure Function App (isolated .NET) called from a Logic App"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "functions"
  legacy-name: "logicapp-function-app"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Azure Function App (isolated .NET) called from a Logic App

Decision (Function App vs local custom function) -> isolated .NET project with HTTP contract -> managed-identity auth + settings per environment -> Logic App call step -> unit-test scaffold -> validate. Names only, never secret values. Shapes not seen in this repo are UNVERIFIED until a designer export or project sample is added via governance-skills.

## When to use

- The artifact decision table (orchestration-lld-build LBO-DT-artifact) selects a Function App for a step
- A solution spec contains an artifact of type function-app
- The same code is needed by more than one Logic App or integration, or needs separate scaling, identity or release cadence

## Not for

- Code only this Logic App needs and that fits in the project: logicapps-transform-custom-code (local function, InvokeFunction)
- Changing a Function App that already exists (update mode is not available; report EXISTS and raise a skill proposal)
- Calling an existing Function App from a workflow: standards-shared-assets (reuseAsset)
- Deploying the Function App (az, pipeline execution): platform-cicd-deployment

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`, `logicapps-transform-custom-code`.

## Inputs

- LLD: function purpose, operations, request/response fields, volumetrics, hosting plan, identity, callers
- Gap-intake answers for artifact:function-app (name, runtime, plan, operations, authentication)
- Existing src/Function folder, if any (inspected first)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **FA-01** `mustNot` - Overwrite or modify an existing Function App folder; report EXISTS and stop (create mode only).
- **FA-02** `mustNot` - Write secret values, keys, connection strings or function keys into code, settings examples or workflow specs; names and Key Vault references only.
- **FA-03** `must` - Authenticate Logic App to Function App with managed identity (Entra token); the audience comes from an app setting. Function keys are not used.
- **FA-04** `must` - Define request and response contracts as typed records from the LLD fields; reject invalid input with 400 and a problem body; never echo internal exception text.
- **FA-05** `must` - Every setting the code reads is listed by name in the settings output and in the provisioning list; no setting is read that the report does not list.
- **FA-06** `should` - Isolated worker model, one function per operation, no shared mutable state, async all the way, cancellation tokens honoured.
- **FA-07** `must` - Package versions, runtime version and the exact hosting configuration are not in this repo as verified shapes: take them from the gap intake or a project sample and mark the rest UNVERIFIED (governance-grounding).
- **FA-08** `must` - Add a unit-test scaffold for every operation and run it when a build environment exists; otherwise say it was not run.

## Procedure

1. **Decide: apply LBO-DT-artifact. Use a Function App only when FA-DT-choice says so; otherwise stop and use logicapps-transform-custom-code.**
2. **Collect facts from the LLD or the gap intake: function app name, .NET version, hosting plan, operations (name, method, request and response fields), authentication, callers, settings. Missing facts become <TODO:...> and open questions - never invented.**
3. **Check the target: if src/Function/<name> exists stop (FA-01).**
4. **Create the project from the templates (FA-T-program, FA-T-function). One HTTP-triggered function per operation, route = operation name, request/response as typed records, validation returns 400 with a problem body, unexpected errors 500 without internal detail.**
5. **Settings: list every app setting by NAME (FA-T-settings) in the five environment settings of the Function App; secrets as Key Vault references; local.settings.json.example holds names only.**
6. **Authentication: Logic App calls with its managed identity; the Function App validates the Entra token (App Service authentication) with the audience from a setting. No function keys in workflows.**
7. **Wire the call into the Logic App workflow spec as an http step with auth ManagedServiceIdentity (audienceSetting) and uriSetting for the base URL; add the settings to the project settings.**
8. **Tests: scaffold one test class per operation (logicapps-unit-testing for the workflow side). Build and run honestly; state if not run.**
9. **Report: files written, settings by name, provisioning list (Function App, plan, identity, role assignments), UNVERIFIED items.**

## Outputs

- `src/Function/<FunctionAppName>/` - Isolated-worker .NET project: Program.cs, host.json, one class per operation, local.settings.json.example (names only)
- `src/Function/<FunctionAppName>.Tests/` - Unit-test project scaffold, one test class per operation (happy path, validation failure)
- `Logic App step` - HTTP action with managed-identity authentication (or Azure Functions built-in action) in the calling workflow spec

## Contract (capability routing)

- Provides: `artifact:function-app`
- Modes: create
- Produces: `src/Function/<FunctionAppName>/`, `src/Function/<FunctionAppName>.Tests/`

## Checklist

- [ ] **FA-CL-1** FA-DT-choice applied and the reason stated
- [ ] **FA-CL-2** Target did not exist; nothing overwritten
- [ ] **FA-CL-3** No secret value anywhere; settings by name; Key Vault references for secrets
- [ ] **FA-CL-4** Managed identity authentication; audience from a setting
- [ ] **FA-CL-5** Contracts typed from the LLD; invalid input returns 400
- [ ] **FA-CL-6** Test scaffold present; run result stated
- [ ] **FA-CL-7** Provisioning list and UNVERIFIED items reported

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - FA-DT-choice Function App or local custom function
- [references/templates.md](references/templates.md) - FA-T-program Program.cs (isolated worker); FA-T-function One HTTP function per operation; FA-T-settings Settings table (names only); FA-T-callstep Workflow-spec step that calls the Function App
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`logicapps-transform-custom-code`, `orchestration-lld-build`, `standards-shared-assets`, `logicapps-settings-connections`, `quality-security-review`, `platform-cicd-deployment`, `logicapps-unit-testing`, `logicapps-oauth-token-caching`

## Next

`logicapps-validate`, `quality-security-review`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

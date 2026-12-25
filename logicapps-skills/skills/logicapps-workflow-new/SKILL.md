---
name: logicapps-workflow-new
description: "Step-by-step recipe to hand-build a complete new Logic App Standard workflow in this repo without a spec file (queue-to-SFTP, queue-to-API, HTTP-to-queue, scheduled) following project standards end to end - gather requirements, choose the template variant, scaffold the wf- folder and workflow.json from the profile skeleton, wire trigger/logging/business steps/Try-Catch (business actions run after business actions, never after a logger call), settings, queue, routing, README, tests, validation and the definition of done. Use when asked to create a new workflow, Logic App project or integration flow by hand."
metadata:
  title: "Create a New Workflow (build orchestrator)"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-new-workflow"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Create a New Workflow (build orchestrator)

Step-by-step recipe to build a complete new workflow (queue-to-SFTP, queue-to-API, HTTP-to-queue, scheduled; Profile B: fan-out parent, incremental sync worker, HTTP orchestrator, read API, transform child) following standards end to end.

## When to use

- Asked to create a new workflow or integration flow (Phase 4 of the orchestrator)

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **NEW-01** `mustNot` - Jump straight to scaffolding for complex/design-driven requests; run the gated sequence first and never claim completeness without the traceability audit.
- **NEW-02** `must` - Business actions runAfter the previous business action, never a logger call.
- **NEW-03** `must` - Profile B definition of done adds: folder name == child host.workflow.id, connections.json entry for every connector used, Response on every path, README workflow table updated.

## Procedure

pre. **BRD/HLD/'end to end' -> orchestration-sdlc; complex/design-driven -> design-intake (approval), complex-patterns (P-ids), decomposition, then build, then traceability. When a spec JSON (workflow-spec.schema.json) already exists from the LLD phase, prefer logicapps-workflow-generator + skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 over manual scaffolding.**
0. **Gather requirements (ask only what is missing)**
   - source (queue/topic/HTTP/schedule/SFTP), target (SFTP/API/queue/DB/blob), entity, payload format, transform, routing, business key for logs, recoverable/non-recoverable rules, environments
   - Profile A defaults: SB peek-lock trigger, Try/Catch, Logger start+success+error, complete on non-recoverable, dead-letter on recoverable
1. **Scaffold the folder and workflow.json from the profile skeleton; never rename an existing folder**
2. **Trigger** - skill `logicapps-triggers`
3. **Variables in one Initialize_variables (A: LoggingData, SourceData + business ones)**
4. **Try content in order (Profile A)**
   - Set_SourceData (runAfter {})
   - Set_LoggingData
   - Calling_Logger_Function_-_Message_Received + Handle_Logger_Function_Error-Start
   - enrichment/routing HTTP (runAfter Set_LoggingData, NOT the logger)
   - validation If; else = Complete + Logger(Error) + Terminate 400
   - transform
   - deliver
   - Complete SB message after delivery
   - Logger success + handler
5. **Catch** - skill `logicapps-error-handling`
6. **Configuration** - skill `logicapps-settings-connections`
   - settings in all env files
   - connections.json entry for every connector used
   - queue.json (A)
   - routing rows (A)
   - Workflows.<wf>.FlowState Disabled in Dev until tested
7. **Docs & tests**
   - README section in the reference style
   - SpecFlow feature: happy + non-recoverable + recoverable; no REPLACE_WITH_* left
8. **Validate (0 errors), then security, code review, traceability, documentation, cicd, monitoring**

## Contract (capability routing)

- Provides: `artifact:logicapp-project`
- Modes: create
- Produces: `src/LogicApp/wf-*/workflow.json`
- Validator: `logicapps-validate/scripts/validate-logicapp.ps1`

## Checklist

- [ ] **NEW-CL-1** logicapps-validate passes
- [ ] **NEW-CL-2** No hard-coded env values / secrets
- [ ] **NEW-CL-3** All paths resolve the SB lock (A) / return a Response (B HTTP)
- [ ] **NEW-CL-4** README + tests + env settings + queue/routing updated
- [ ] **NEW-CL-5** Summary tells the user what to provision (Key Vault secrets, queues, routing rows, connections)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - NEW-DT-templateA Template: queue -> transform -> SFTP (copy wf-SolacetoMarsSFTP-BillingDocument and replace); NEW-DT-variants Template variants
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `standard.skeleton.profileA`, `standard.skeleton.profileB.http`, `pattern.P14`, `pattern.P15`, `pattern.P16`, `pattern.apimFrontedReadApi`.

## Related skills

`orchestration-sdlc`, `logicapps-workflow-generator`, `design-intake`, `design-integration-patterns`, `design-decomposition`, `logicapps-triggers`, `standards-logging`, `logicapps-actions-builtin`, `logicapps-conditions`, `logicapps-transforms`, `logicapps-actions-connector`, `logicapps-error-handling`, `logicapps-settings-connections`, `logicapps-validate`, `quality-traceability-testing`, `logicapps-http-api`, `logicapps-watermark-paging`, `logicapps-catalog`

## Next

`quality-security-review`, `quality-code-review`, `quality-traceability-testing`, `quality-documentation`, `platform-cicd-deployment`, `platform-monitoring-operations`

Machine-readable rules: `assets/rules.json`.

---
name: platform-infra-bicep
description: "Generate the Bicep that provisions what a Logic App build depends on, replacing the manual 'You must provision' list: Service Bus queues/topics/subscriptions with dead-letter and delivery settings, Key Vault secret NAMES (no values) referenced by the app settings, and the role assignments that give the Logic App managed identity access (Service Bus send/receive, Key Vault secret read). One parameter file per environment. Use when the solution spec has an artifact of type infra-bicep or the build report would otherwise list manual provisioning. Create mode only."
metadata:
  title: "Infrastructure as code (Bicep): Service Bus entities, Key Vault secret names, RBAC for the Logic App identity"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "platform"
  legacy-name: "logicapp-infra-bicep"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Infrastructure as code (Bicep): Service Bus entities, Key Vault secret names, RBAC for the Logic App identity

Provisioning list (queues, secrets, RBAC) from the solution spec -> main.bicep + modules + five parameter files -> what-if instructions. Secret names only, never values. Resource API versions and role-definition ids are documented but unverified in this repo: confirm against current Microsoft documentation before first use (governance-grounding).

## When to use

- A solution spec contains an artifact of type infra-bicep
- The build report would list Service Bus entities, Key Vault secrets or role assignments to create by hand
- A new queue/topic or secret reference is added to the settings of a Logic App

## Not for

- Changing infrastructure that already exists (update mode is not available; report EXISTS)
- Queue definition files used by an existing pipeline (queue.json): logicapps-settings-connections
- Executing the deployment (az deployment, pipelines): platform-cicd-deployment
- Creating the Logic App, plan or storage account resources themselves unless the LLD asks for it

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`, `logicapps-settings-connections`.

## Inputs

- Solution spec provisioning list and servicebus-entity artifacts
- LLD: namespace name per environment, queue/topic names, dead-letter/TTL/lock/max-delivery values, Key Vault name, secret names, the identity to authorise
- The five environment settings of the Logic App (to align secret and queue names)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **IB-01** `mustNot` - Overwrite existing infrastructure code or resources; report EXISTS and stop (create mode only).
- **IB-02** `mustNot` - Put secret values, keys, connection strings, SAS tokens or passwords in Bicep, parameter files or reports. Secret NAMES only; values are set out of band.
- **IB-03** `mustNot` - Run a deployment or what-if against a real subscription from this skill; produce the commands for the user.
- **IB-04** `must` - Least privilege: role assignments scoped to the narrowest resource that works (entity before namespace, secret-read before vault admin); each assignment states the workflow action that needs it.
- **IB-05** `must` - Resource API versions and built-in role-definition ids are not verified in this repo: take them from current Microsoft documentation, cite the page and date in the file header, and list them under UNVERIFIED until a reviewer confirms (governance-grounding GRD-01).
- **IB-06** `must` - Entity names, counts and limits come from the LLD or a question id; unstated Service Bus settings use the documented project defaults and are reported ASSUMED-DEFAULT.
- **IB-07** `should` - Reference existing shared resources (namespace, Key Vault) with the existing keyword instead of redeclaring them; declare only what this solution adds.
- **IB-08** `should` - Keep the five parameter files identical in shape (same parameter names) so settings parity checks stay meaningful.

## Procedure

1. **Read the provisioning list and servicebus-entity artifacts of the solution spec; every name must come from the LLD, a question id or the naming rules. Missing = <TODO:...> and an open question.**
2. **Check the target: if infra/ already contains these resources stop (IB-01).**
3. **Entities: one module per resource family. Queue properties (dead-lettering, lock duration, TTL, max delivery count, duplicate detection) are the LLD values; unstated values use the project defaults from logicapps-settings-connections and are listed ASSUMED-DEFAULT with their approvals.json id.**
4. **Secrets: declare secret NAMES the app settings reference as Key Vault references; the template never contains a value, a secret resource with a value, or a default for one (IB-02). Values are a manual step in PROVISIONING.md.**
5. **RBAC: grant the Logic App managed identity only the roles the workflows need (Service Bus sender/receiver on the specific entity or namespace, Key Vault secret read on the vault). Role definition ids are parameters with a comment citing the Microsoft built-in role name; confirm them before first use (IB-05).**
6. **Parameters: one .bicepparam per environment; names and ids only. Environment differences come from the LLD connectivity table.**
7. **Verify: bicep build and az deployment what-if when the tools exist; otherwise state they were not run. Never run a deployment.**
8. **Report PROVISIONING.md: created resources, manual steps, UNVERIFIED items; and update the solution provisioning list so the build report no longer asks for manual creation of what the template covers.**

## Outputs

- `infra/main.bicep` - Entry template: existing namespace and Key Vault referenced, modules for entities and role assignments
- `infra/modules/servicebus-entities.bicep` - Queues/topics/subscriptions with dead-letter and delivery settings from the LLD
- `infra/modules/rbac.bicep` - Role assignments for the Logic App managed identity
- `infra/parameters/<env>.bicepparam` - One parameter file per environment (Dev, QA, Stage, Prod, DR): names and ids only
- `docs/integrations/<id>/PROVISIONING.md` - What the template creates, what stays manual (secret VALUES, approvals), the what-if command

## Contract (capability routing)

- Provides: `artifact:infra-bicep`
- Modes: create
- Produces: `infra/main.bicep`, `infra/modules/`, `infra/parameters/<env>.bicepparam`

## Checklist

- [ ] **IB-CL-1** Nothing existing overwritten
- [ ] **IB-CL-2** No secret value in any file (names only)
- [ ] **IB-CL-3** Every queue/secret name traces to the LLD, a question id or the naming rules
- [ ] **IB-CL-4** RBAC least privilege; each assignment justified
- [ ] **IB-CL-5** API versions and role ids cited and listed UNVERIFIED until reviewed
- [ ] **IB-CL-6** Five parameter files, same shape
- [ ] **IB-CL-7** Solution provisioning list updated; deployment commands given, not run

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - IB-T-main main.bicep skeleton; IB-T-provisioning PROVISIONING.md
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`logicapps-settings-connections`, `orchestration-lld-build`, `quality-security-review`, `platform-cicd-deployment`, `logicapps-oauth-token-caching`, `standards-project`

## Next

`logicapps-validate`, `quality-security-review`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

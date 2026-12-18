---
name: platform-cicd-deployment
description: "Build, package, release and roll back Logic Apps Standard changes in this repo - manifest.yml resource map, ReplaceToken.ps1 token substitution of *settings.json from pipelines/Variables, sbQueue.ps1 queue provisioning from queue.json, workflow FlowState enable/disable, environment promotion Dev->QA->Stage->Prod->DR, release checklist, smoke test and rollback. Use when preparing a release, adding infrastructure for a workflow, or debugging a deployment."
metadata:
  title: "CI/CD & Release"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "release"
  profiles: "A,B"
  group: "platform"
  legacy-name: "logicapp-cicd-deployment"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# CI/CD & Release

Build, package, release and roll back: manifest.yml, ReplaceToken.ps1 settings tokens, sbQueue.ps1 queues, FlowState, promotion Dev->QA->Stage->Prod->DR, release checklist, smoke test, rollback. Describes what the repo supports; never invent pipeline YAML that doesn't exist.

## When to use

- Preparing a release
- Adding infrastructure for a workflow
- Debugging a deployment

## Load first

Read these skills before this one: `standards-project`, `logicapps-settings-connections`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CICD-01** `mustNot` - Invent pipeline YAML that is not in the repo; ask for the user's Azure DevOps/GitHub pipeline definition before editing.
- **CICD-02** `must` - Rollback: redeploy the previous tag (in-flight runs finish on their version); fast stop = FlowState Disabled (check lock duration/TTL/MaxDeliveryCount before long disables); data changes need a reverse script written before release; afterwards review DLQ and resubmit deliberately.

## Procedure

1. **Pre-merge: validator 0 errors; code review; security review no High; traceability audit**
2. **Token check: every new #{Token}# has a value in all five Vars files (run ReplaceToken locally to a temp output; never commit it)**
3. **Infra first: queues, routing rows, Key Vault secrets, RBAC, SFTP folders, APIM products/subscriptions, firewall rules, API connections - before enabling the workflow; list them in release notes with owner**
4. **Deploy order: infra/data -> Logic App code (zip deploy; B: build functions first) -> app settings -> enable workflow**
5. **FlowState: new workflows Disabled in lower envs until tested; Prod only after Stage sign-off; DR per runbook (usually Disabled until failover) - confirm**
6. **Promotion Dev -> QA -> Stage -> Prod -> DR: same artifact, different settings; never hot-edit in the portal (back-port emergency edits the same day)**
7. **Smoke test per env: one synthetic message/request, run Succeeded, queue empty, target received, logs present**
8. **Tag: update manifest.yml tag-name, tag-description, work-item-id; tag the commit**

## Contract (capability routing)

- Provides: `artifact:pipeline`
- Modes: create

## Checklist

- [ ] **CICD-CL-1** validator 0 errors, tests built (run status stated)
- [ ] **CICD-CL-2** settings files + Vars files + queue.json (+ routing) updated and consistent
- [ ] **CICD-CL-3** Key Vault secrets created in each env (names listed), RBAC granted, connections deployed
- [ ] **CICD-CL-4** manifest.yml bumped; release notes list workflows, config, infra, known risks
- [ ] **CICD-CL-5** rollback plan written
- [ ] **CICD-CL-6** ops handover updated: alerts, runbook, DLQ owner

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CICD-DT-assets Repo deployment assets (Profile A); CICD-DT-failures Common failures
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `config.manifestYml`, `config.pipelineTokens`, `config.queueJson`, `config.flowState`, `config.functionsProject`, `config.rbac`.

## Related skills

`platform-monitoring-operations`, `quality-documentation`, `logicapps-transform-custom-code`, `logicapps-catalog`

## Next

`platform-monitoring-operations`

Machine-readable rules: `assets/rules.json`.

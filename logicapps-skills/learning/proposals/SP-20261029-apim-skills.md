# Skill Change Proposal SP-20261029-apim-skills

| Field | Value |
|---|---|
| Type | NEW-SKILL |
| Status | READY-FOR-REVIEW |
| Raised by (agent/person) | Claude Code agent, at the request of the skills maintainer |
| Project / task context | Teta Payroll (I003797) LLD needs an APIM API in front of `wf-TetaToASB-Publish`; the capability map had no provider for `artifact:apim-api` |
| Skills version in use | 2.1.0 (unreleased) |
| Affected skills / files | new `apim-api-design/**`, `apim-policies/**`; `orchestration-lld-build/assets/capabilities.json` (+`pattern:apim-policy`), `orchestration-lld-build/assets/rules.json` (build table, related); `tools/governance/Test-SkillsSecurity.ps1` (anchors); `skills-ownership.json`; `README.md`; `CHANGELOG.md`; regenerated `logicapps-catalog/assets/index.json`, `skills-manifest.json` |
| Affected projects / workflows | None (create mode only) |
| Required approver | `@your-org/skill-owners` |
| Proposed version bump | none beyond 2.1.0 (same unreleased minor) |

## 1. Problem / gap
`artifact:apim-api` was declared in the capability vocabulary and the solution-spec schema, but no skill provided it, so every LLD that exposes an API reported a GAP and the APIM part was left to manual work. The user-level skill `ais-apim-api-pattern` holds the conventions (Swagger per environment, per-operation policy, named values, pipeline config) but is not part of this library and is not reachable by the capability map.

## 2. Evidence (synthetic values only)
- `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1` on the Lucernex and Teta solution specs: APIM never appears as a buildable artifact; Teta LLD 4.2 and 11 steps 1-2 require an OAuth 2.0 API in front of the Request trigger.
- Reference layout: `Src/APIM` and `pipelines/Utilities/APIM` of `magento-petc-transactionalhistory-sys` (read through `ais-apim-api-pattern`).
- NOT verified: a run of the new skills on a real LLD, deployment of the generated files to APIM, the pipeline folder layout against the platform pipeline.

## 3. Proposed change
- `apim-api-design` (`proposed`): provides `artifact:apim-api`, create mode, no entrypoint tool. Procedure: operations -> Swagger x5 -> policies -> named values -> pipeline config -> consistency check -> manual steps. Rules APIMA-01 (no secret values, sig Key Vault backed) and APIMA-02 (no overwrite) are anchored.
- `apim-policies` (`proposed`): provides new capability `pattern:apim-policy`. Policy order table, six XML templates, rules APIMP-01..10; APIMP-01 (no literals) anchored.
- Orchestrator build table routes `apim-api` to the new skill; `sql-script` stays a GAP.

## 4. Impact and compatibility
Not breaking. New optional skills and one new capability id. No existing rule changed.
Follow-ups: `tools/New-ApimFromSpec.ps1` (deterministic generator, then add `entrypoint` to the contract); update mode; reconcile the pipeline file layout with the platform pipeline.

## 5. Tests / validation examples
`tools/build/New-SkillsCatalogIndex.ps1`, `tools/build/New-SkillsManifest.ps1`, `tools/governance/Test-SkillsLint.ps1`, `tools/governance/Test-SkillsSecurity.ps1` pass. `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1` on a spec with an `apim-api` artifact shows it COVERED with builder `apim-api-design`.

## 6. Risk / security
Adds mandatory anchors and weakens none. Templates contain placeholders and `{{named values}}` only; the security scan finds no secret pattern. The policy templates forward no consumer token to the Logic App (APIMP-02).

## 7. Reviewer decision (owners fill)

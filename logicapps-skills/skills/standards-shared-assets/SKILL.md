---
name: standards-shared-assets
description: "Registry of existing reusable assets - Azure Functions (e.g. PGP decrypt), shared Logic App workflows, APIM APIs, maps, SQL objects - with the capabilities they provide and how a workflow calls them (setting names, auth, request/response). Used by orchestration-lld-build to resolve capability GAPs: asks the user for an existing asset or a new-asset request, captures the answer with skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 and makes it findable for the next LLD. Use when a capability map shows a GAP or the user names an existing asset to reuse."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Shared Assets Registry (reuse existing functions, workflows, APIs)"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "reference"
  profiles: "A,B"
  group: "standards"
  legacy-name: "logicapp-shared-assets"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Shared Assets Registry (reuse existing functions, workflows, APIs)

assets.json lists reusable assets by capability. A GAP in the capability map triggers a gap intake: the user chooses existing asset (details captured), new asset (request captured) or stub. Add-AssetKnowledge.ps1 turns the answers into a proposal and, in the central repo, applies it to assets.json (status proposed or planned) so the next capability map finds it.

## When to use

- skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 reports a GAP (no skill provides a capability)
- The user says an existing function / workflow / API already does part of the LLD
- Recording a newly built shared asset so other integrations reuse it

## Not for

- Connector operations and action shapes - those belong in logicapps-catalog (governance-skill-learning)
- Secret values of any kind - only names are recorded

## Load first

Read these skills before this one: `governance-grounding`.

## Inputs

- docs/integrations/<solution.id>/gap-intake.json - written by skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 -OutDir, answered with the user
- standards-shared-assets/assets/schema/asset.schema.json

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SA-01** `mustNot` - Record a secret value, key, password, certificate, connection string or token in an asset entry, proposal or intake file - names of settings and Key Vault secrets only.
- **SA-02** `mustNot` - Assume an existing asset exists or invent its endpoint/contract; a GAP is resolved only by the user's answer (existing / new / stub).
- **SA-03** `must` - Capture user answers through skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 (proposal first); assets.json is changed only with -Apply in the central skills repo, never in a project repo.
- **SA-04** `must` - User-provided assets enter as status proposed and are reported as PARTIAL / UNVERIFIED until the skill owners approve them.
- **SA-05** `should` - Prefer reusing an approved asset over building a new artifact for the same capability.

## Procedure

1. **Read gap-intake.json; for each GAP ask the user ONE question with three options: existing asset / create new asset / stub for now (SA-DT-choice)**
2. **Existing asset: ask the generic intake questions (SA-DT-intake) plus the capability's own intake questions from capabilities.json; record answers in the gap's answer.asset (names only)**
3. **New asset: record the requirements in answer.request (what it must do, inputs/outputs, hosting preference, owner); the artifact stays GAP and gets a <TODO> stub until the asset exists**
4. **Run skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile docs/integrations/<id>/gap-intake.json - writes the proposal(s) to learning/proposals/ and prints secret-pattern rejections**
5. **Central skills repo maintainer: review, then skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile ... -Apply (adds status proposed / planned), tools/build/New-SkillsCatalogIndex.ps1, tools/build/New-SkillsManifest.ps1, release. Owners later set status approved**
6. **In the current build: set artifact.reuseAsset = <asset id> in solution.json for reused assets, add the asset's settings/secretSettings to the workflow spec and use its workflowStep; re-run Get-CapabilityMap.ps1**

## Outputs

- `learning/proposals/SP-<date>-asset-<slug>.md|json` - Asset proposal (existing asset) or asset request (new asset)
- `standards-shared-assets/assets/assets.json` - Updated only with -Apply in the central skills repo

## Checklist

- [ ] **SA-CL-1** Every GAP has an answer (existing / new / stub) in gap-intake.json
- [ ] **SA-CL-2** Add-AssetKnowledge.ps1 ran with 0 rejections; proposals written
- [ ] **SA-CL-3** solution.json reuseAsset set for reused assets; capability map re-run

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - SA-DT-choice Gap intake choice -> result; SA-DT-intake Generic intake questions (every GAP)
- [references/templates.md](references/templates.md) - SA-T-question Gap question to the user
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Scripts

- `scripts/Add-AssetKnowledge.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`orchestration-lld-build`, `governance-skills`, `governance-skill-learning`, `logicapps-transform-custom-code`, `logicapps-settings-connections`, `logicapps-workflow-generator`

## Next

`orchestration-lld-build`

Machine-readable rules: `assets/rules.json`.

# Skill Change Proposal SP-20261028-lld-build-orchestrator

| Field | Value |
|---|---|
| Type | NEW-SKILL |
| Status | READY-FOR-REVIEW |
| Raised by (agent/person) | Claude Code agent, at the request of the skills maintainer |
| Project / task context | Build new AIS integrations directly from an LLD (Logic App workflows, maps, custom code, queues, tests) |
| Skills version in use | 2.0.0 (unreleased) |
| Affected skills / files | new `orchestration-lld-build/**`, `standards-shared-assets/**`, `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1`, `skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1`; `contract` added to 26 skills; `orchestration-sdlc` (triage row, related); `logicapps-catalog/assets/schema/skill.schema.json`; `tools/build/New-SkillsCatalogIndex.ps1`, `tools/governance/Test-SkillsLint.ps1`, `tools/governance/Test-SkillsSecurity.ps1` |
| Affected projects / workflows | None (create mode only; existing workflows are never touched) |
| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |
| Proposed version bump | minor (2.1.0) |

## 1. Problem / gap
`orchestration-sdlc` sequences phases but chooses skills from a fixed table in its own text. Each new skill means editing the orchestrator, and nothing checks that a design need (PGP decryption, an APIM API, SQL scripts) has a skill behind it before the build starts. There is also no machine form of an LLD that covers more than Logic App workflows: `workflow-spec.schema.json` describes one Logic App project only.
Coverage check: `orchestration-sdlc` (capability-map step is manual prose), `logicapps-workflow-generator` (one artifact type), `design-intake` (Design Brief, no routing). None routes by declared capability.

## 2. Evidence (synthetic values only)
- `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 -SolutionSpec orchestration-lld-build/assets/spec/examples/invoice-queue-to-api.solution.json` -> 10 COVERED / 0 PARTIAL / 2 GAP, 5 artifacts in build order, exit 0 (run 2026-10-28).
- Same spec with `wf-SolaceToPartnerApi-Invoice` present under the target root -> `BLOCKED - targets already exist`, exit 2.
- Spec with `mode: update`, an unknown artifact type and a dangling `dependsOn` -> 4 errors, exit 1.
- Gap loop on a scratch copy: PGP answered "existing" -> registered `proposed`, next map shows PARTIAL + reuse candidate, `reuseAsset` -> REUSE; SQL answered "new" -> `planned`, still GAP; an answer with a URL containing `code=` was rejected and nothing was written (exit 1).
- What was NOT verified: an end-to-end run on a real LLD through Gate B. Builder output quality is unchanged, because the builder skills are unchanged.

## 3. Proposed change
- New skill `orchestration-lld-build` (status `proposed`). Rules: LBO-01 mustNot overwrite existing artifacts; LBO-02 mustNot build before Gate A; LBO-03 to LBO-06 must (lldRefs, routing from the tool only, validate to 0 errors, secret names only).
- `capabilities.json` vocabulary; `solution-spec.schema.json` + synthetic example.
- Optional `contract` in `skill.schema.json`; contracts on the builder and pattern skills; `index.json` carries them.
- `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1` (read-only; writes only to `-OutDir`, including `gap-intake.json`).
- Gap intake and asset reuse: new skill `standards-shared-assets` (registry `assets.json`, `asset.schema.json`; SA-01 no secret values, SA-02 never assume an asset). Orchestrator rule LBO-09 asks the user about every GAP (existing asset / new asset / stub). `skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1` turns answers into a proposal and, with `-Apply` in the central repo, into registry entries (`proposed` / `planned`) so the next LLD finds them.

## 4. Impact and compatibility
Not breaking: `contract` is optional and no existing rule changed. Consumers get one new skill and tool. `orchestration-sdlc` only gains a hand-off note for LLD input.
Follow-ups (separate SPs): update mode (as-is inventory, spec diff, change plan, `modes: ["update"]`); builder skills for `artifact:apim-api`, `artifact:sql-script` and `capability:pgp-encrypt-decrypt`.

## 5. Tests / validation examples
`tools/governance/Test-SkillsLint.ps1`, `tools/governance/Test-SkillsSecurity.ps1`, `tools/eval/Test-ValidatorFixtures.ps1` pass. Run the capability map command in section 2; the expected result is given there.

## 6. Risk / security
Adds mandatory anchors (LBO-01/LBO-02) and weakens none. The new tool reads JSON and writes only to the given output folder. It runs no other scripts, downloads nothing and holds no secrets. The example uses `example.invalid` values.

## 7. Reviewer decision (owners fill)

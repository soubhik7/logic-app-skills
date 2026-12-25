# Skill Change Proposal SP-20261029-lld-readiness

| Field | Value |
|---|---|
| Type | NEW-SKILL |
| Status | READY-FOR-REVIEW |
| Raised by (agent/person) | GitHub Copilot agent, backlog items B-101, B-102, B-103, B-104, B-105, B-106 (`docs/backlog/lld-agent-backlog.md`, epic E1 LLD readiness gate) |
| Project / task context | Central skills repo; gate before `orchestration-lld-build` extracts a solution spec |
| Skills version in use | 2.1.0 (unreleased candidate) |
| Affected skills / files | `design-lld-readiness/assets/rules.json` (new), `orchestration-lld-build/assets/capabilities.json` (+requiredFacts, +check:lld-readiness, +$schema), `orchestration-lld-build/assets/spec/capabilities.schema.json` (new), `spec/questions.schema.json` (new), `spec/readiness-input.schema.json` (new), `spec/examples/lucernex-readiness-input.json` (new), `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1` (new), `orchestration-lld-build/assets/rules.json` (step 0c, rule LBO-10), `orchestration-sdlc/assets/rules.json` (step 0.5), `standards-project/assets/rules.json` (skill map), `README.md`, `skills-ownership.json` |
| Affected projects / workflows | Every future LLD build (step 0 of both orchestrators) |
| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |
| Proposed version bump | minor (2.2.0), amended into the still-unreleased 2.1.0 CHANGELOG entry per repo convention until a version is tagged |

## 1. Problem / gap
Neither orchestrator checked, before Gate A, whether the LLD actually states the facts a build needs. An agent could extract a solution spec straight from an incomplete LLD, silently guess a missing SFTP folder mask or Solace auth mechanism, and only discover the gap during the build or (worse) not at all. The backlog (E1) asked for a readiness gate: classify the LLD's pattern, check a structured fact list per capability, and stop on anything a human must decide (BLOCKER), while still letting MINOR gaps proceed with a recorded, sign-off-able default.

## 2. Evidence
- `capabilities.json` (pre-change) had only free-text `intake` arrays on 3 capabilities (`apim-api`, `sql-script`, `solace`) - no severity, no question template, no machine-checkable "has this been asked" state.
- `orchestration-lld-build` step 0 had no fact-completeness check; Gate A could be reached with silent gaps.
- Verified the new pattern classifier (LLDR-DT-pattern) against the two real builds in this repo: I002659A (Lucernex) `wf-MarsSFTP2ASB-JournalEntry` = file-to-queue, `wf-ASB2Solace-JournalEntry` = pub-sub; I003797 (Teta) `wf-TetaToASB-Publish` = api-to-queue (Request trigger behind APIM, no debatching), `wf-ASBToSolace-Publish` = pub-sub. Both solutions are the composite row (chain of two patterns), confirming the classifier does not force one pattern onto a whole solution.
- Ran `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1` against a synthetic `spec/examples/lucernex-readiness-input.json` modelled on the real Lucernex facts: produced `readiness.json`/`READINESS.md`/`questions.json`, exit 3 (one BLOCKER - Solace base URL AMBIGUOUS). After simulating an answer to that question in `questions.json` and re-running, the BLOCKER count dropped to 0 and the answer was preserved (exit changed 3 -> 1, remaining open MAJOR facts only) - confirms LLDR-04 (never silently drop an answered row).

## 3. Proposed change
1. New required-facts schema (`capabilities.schema.json`): every capability may declare `requiredFacts[]` (id, description, severity BLOCKER/MAJOR/MINOR, lldSectionHint, questionTemplate, options, assumedDefaultAllowed, assumedDefault). Schema enforces BLOCKER facts cannot allow an assumed default.
2. Populated `requiredFacts` for all 10 `artifact:*`, 5 `trigger:*`, 9 `connector:*`, 5 `transform:*` capabilities (B-102 scope) plus the 3 asset-shaped `capability:*` entries (bonus, converting their existing `intake` arrays) - 84 facts total. `pattern:*` and `check:*` capabilities are left without `requiredFacts` in this pass (they are applied by the builder, not facts to extract from the LLD); a future SP can extend them if a pattern capability turns out to need its own gating facts.
3. New skill `design-lld-readiness` (`proposed`): decision tables LLDR-DT-pattern (classifier), LLDR-DT-status (fact search result -> status -> action), LLDR-DT-exit (readiness result -> tool exit code); rules LLDR-01..07.
4. New tool `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1`: validates and scores an agent-authored `readiness-input.json` (the agent reads the LLD and records findings; the tool never reads the LLD itself, mirroring how `Get-CapabilityMap.ps1` consumes a structured spec rather than parsing prose). Writes `readiness.json`, `READINESS.md`, `questions.json`; exit 3/1/0/2 per LLDR-DT-exit.
5. Wired as step 0.5 of `orchestration-sdlc` (LLD triage row updated) and step 0c of `orchestration-lld-build` (new rule LBO-10: do not extract a solution spec while a BLOCKER is open).
6. Registered in `standards-project` skill map, `README.md` lifecycle table, `skills-ownership.json` (status `proposed`, since 2.2.0), and regenerated `logicapps-catalog/assets/index.json` / `skills-manifest.json`.

## 4. Impact and compatibility
Additive: `requiredFacts` is optional on every capability, so `Get-CapabilityMap.ps1` and existing solution specs are unaffected (confirmed: `Test-ValidatorFixtures.ps1` still passes all 7 cases after this change). New rule LBO-10 changes orchestrator behaviour going forward (readiness must reach exit 0/1 before step 1) but does not touch any already-built artifact.

## 5. Tests / validation examples
- `node -e "JSON.parse(...)"` over every new/edited JSON file (all valid).
- Custom validation script checked all 84 `requiredFacts` against the schema's id-format, severity enum, and the "BLOCKER implies assumedDefaultAllowed=false" rule - all valid.
- `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1` run against `spec/examples/lucernex-readiness-input.json`: initial exit 3 (1 BLOCKER), re-run after answering the BLOCKER in `questions.json`: exit 1 (BLOCKER cleared, 2 MAJOR remain), answer preserved.
- `tools/build/New-SkillsCatalogIndex.ps1`, `tools/build/New-SkillsManifest.ps1`, `tools/governance/Test-SkillsLint.ps1`, `tools/governance/Test-SkillsSecurity.ps1`, `tools/eval/Test-ValidatorFixtures.ps1` all pass after the change.

## 6. Risk / security
No secrets involved (facts are names/structure, not values). `capabilities.json` requiredFacts questionTemplates only ever ask for setting/secret **names**, never values, consistent with existing capability `intake` conventions.

## 7. Reviewer decision (owners fill)

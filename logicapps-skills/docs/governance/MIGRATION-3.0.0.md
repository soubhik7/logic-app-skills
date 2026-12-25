# Migration 2.2.0 -> 3.0.0 (LogicAppAutomation -> integration-skills)

Built on 2026-11-26 from `C:\IBM7\AntiGravity\2027\LogicAppAutomation` (branch `main`, unchanged). The new tree is the folder
`integration-skills/`; nothing in the old layout was modified or deleted.

## What was converted mechanically

- 57 `logicapp-*/skill.json` -> `skills/<new-name>/assets/rules.json` (content kept; skill names and paths in text rewritten), plus a rendered `SKILL.md` and `references/*.md`.
- Data files moved into the owning skill's `assets/` (catalog, schemas, verified registry, capabilities, specs, shared assets).
- Scripts moved (table below); `$Root` resolution changed because every script now sits two folders deep.
- Golden cases `harness/corpus/<ID>/` -> `evals/golden/<ID>/` (`input/`, `expected/`, draft `acceptance.json`); `case.json` paths updated; inputs and expected files byte-identical.

## Rule text changed because of the format change (D3)

- `logicapps-catalog` CAT-04: "JSON-only, no SKILL.md" -> SKILL.md is rendered from `assets/rules.json`.
- `governance-skills` GOV-02: integrity check parameter `-SkillsPath .github/skills` -> `-Root .github` (run by the sessionStart hook).
- Bare mentions of `skill.json` inside skills -> `assets/rules.json`; "sibling of skills-logicapp" -> project repo.
No other rule text, level or id was changed.

## What is new (hand-written)

Skills `governance-decision-log` and `quality-judging`; all agents; all hooks; instructions; prompts; `Test-SkillsLint.ps1`,
`New-SkillsManifest.ps1`, `Test-SkillsIntegrity.ps1`, `Sync-Skills.ps1` (rewritten for the new layout); `tests/hooks/Test-Hooks.ps1`;
templates; CI workflows.

## Not verified when this was built (run these first)

The build machine had no PowerShell, so **no .ps1 file was executed**. Python checks that did run: Agent Skills spec
(`skills-ref validate`) on every skill, SKILL.md render check, JSON parse of every JSON file, a Python port of the lint rules,
security-scan patterns over the scanned folders, and the manifest hash.

```
pwsh -NoProfile -File tools/governance/Test-SkillsLint.ps1
pwsh -NoProfile -File tools/governance/Test-SkillsSecurity.ps1 ; pwsh -NoProfile -File tools/governance/Test-SkillsSecurity.ps1 -SelfTest
pwsh -NoProfile -File tests/hooks/Test-Hooks.ps1
pwsh -NoProfile -File tools/eval/Test-ValidatorFixtures.ps1            # expect 11/11
pwsh -NoProfile -File tools/eval/Invoke-SkillsEval.ps1                 # expect no regression vs evals/baseline.json
pwsh -NoProfile -File tools/build/New-SkillsCatalogIndex.ps1 ; pwsh -NoProfile -File tools/build/New-SkillsManifest.ps1   # PS formatting may differ from the Python-generated files
```

Known open items: [SP-20261126-decision-store-migration](../../learning/proposals/SP-20261126-decision-store-migration.md)
(LBO / LLDR rules still describe approvals.json), [SP-20261126-headless-runner-copilot-cli](../../learning/proposals/SP-20261126-headless-runner-copilot-cli.md)
(`Invoke-LldBuild.ps1` still calls the claude CLI). Ported 2.x scripts use backslash paths and were only ever run on Windows; CI keeps `windows-latest`.

## Script moves

| 2.x | 3.0.0 |
|---|---|
| `tools/Add-AssetKnowledge.ps1` | `skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1` |
| `tools/Add-SkillKnowledge.ps1` | `skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1` |
| `tools/Approve-AssumedDefaults.ps1` | `skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1` |
| `tools/Compare-WorkflowStructure.ps1` | `tools/eval/Compare-WorkflowStructure.ps1` |
| `tools/Get-CapabilityMap.ps1` | `skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1` |
| `tools/Get-LogicAppSkill.ps1` | `tools/build/Get-LogicAppSkill.ps1` |
| `tools/Invoke-LldBuild.ps1` | `skills/orchestration-lld-build/scripts/Invoke-LldBuild.ps1` |
| `tools/Invoke-ReadinessMutations.ps1` | `tools/eval/Invoke-ReadinessMutations.ps1` |
| `tools/Invoke-SkillsEval.ps1` | `tools/eval/Invoke-SkillsEval.ps1` |
| `tools/New-GoldenCase.ps1` | `tools/eval/New-GoldenCase.ps1` |
| `tools/New-LogicAppFromSpec.ps1` | `skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1` |
| `tools/New-SkillsCatalogIndex.ps1` | `tools/build/New-SkillsCatalogIndex.ps1` |
| `tools/New-SkillsManifest.ps1` | `tools/build/New-SkillsManifest.ps1` |
| `tools/Set-GateApproval.ps1` | `skills/orchestration-lld-build/scripts/Set-GateApproval.ps1` |
| `tools/Sync-Skills.ps1` | `tools/sync/Sync-Skills.ps1` |
| `tools/Test-LiteralProvenance.ps1` | `skills/governance-grounding/scripts/Test-LiteralProvenance.ps1` |
| `tools/Test-LldReadiness.ps1` | `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1` |
| `tools/Test-SkillsLint.ps1` | `tools/governance/Test-SkillsLint.ps1` |
| `tools/Test-SkillsSecurity.ps1` | `tools/governance/Test-SkillsSecurity.ps1` |
| `tools/Test-ValidatorFixtures.ps1` | `tools/eval/Test-ValidatorFixtures.ps1` |
| `logicapp-validate/validate-logicapp.ps1` | `skills/logicapps-validate/scripts/validate-logicapp.ps1` |
| `logicapp-skill-governance/Test-SkillsIntegrity.ps1` | `skills/governance-skills/scripts/Test-SkillsIntegrity.ps1` |
| `tools/hooks/Block-SkillEdits.ps1` | `hooks/scripts/Guard-GovernedFiles.ps1` (rewritten, Copilot payload) |
| `tools/hooks/Invoke-ValidateOnWrite.ps1` | `hooks/scripts/Invoke-ValidateOnWrite.ps1` (rewritten, additionalContext) |
| `tools/hooks/Test-BuildOutputs.ps1` | `hooks/scripts/Test-CompletionGate.ps1` (rewritten, agentStop) |
| `tools/hooks/settings.example.json` | `hooks/integration-governance.json` |
| `.claude/agents/lld-integration-builder.md` | `agents/orchestrator.agent.md` |
| `.claude/agents/lld-readiness-reviewer.md` | `agents/readiness-reviewer.agent.md` |
| `.claude/agents/artifact-planner.md` | `agents/planner.agent.md` |
| `.claude/agents/artifact-builder.md` | `agents/builder.agent.md` |
| `.claude/agents/build-verifier.md` | `agents/verifier.agent.md` |
| `governance/*.md` | `docs/governance/*.md` |
| `governance/proposals/*` | `learning/proposals/*` |
| `governance/CODEOWNERS`, `pull_request_template.md`, `github/skills-central-ci.yml` | `.github/` (`ci.yml`, `release.yml`) |
| `governance/consumer/*`, `copilot-instructions.template.md` | `templates/integration-scaffold/`, `templates/consumer/` |
| `harness/` | `evals/` |
| `src/LogicApp/wf-Comprehensive-OrderProcessing/` | `samples/` (fails the validator, F6) |
| `tools/Get-LogicAppSkill.ps1` | `tools/build/Get-LogicAppSkill.ps1` (legacy - Copilot discovers skills itself) |

## Skill renames

| 2.x | 3.0.0 |
|---|---|
| `logicapp-ado-connector` | `logicapps-ado-connector` |
| `logicapp-apim-api` | `apim-api-design` |
| `logicapp-apim-policies` | `apim-policies` |
| `logicapp-builtin-actions` | `logicapps-actions-builtin` |
| `logicapp-catalog` | `logicapps-catalog` |
| `logicapp-cicd-deployment` | `platform-cicd-deployment` |
| `logicapp-code-review` | `quality-code-review` |
| `logicapp-complex-patterns` | `design-integration-patterns` |
| `logicapp-conditions` | `logicapps-conditions` |
| `logicapp-connector-actions` | `logicapps-actions-connector` |
| `logicapp-decomposition` | `design-decomposition` |
| `logicapp-design-intake` | `design-intake` |
| `logicapp-documentation` | `quality-documentation` |
| `logicapp-error-handling` | `logicapps-error-handling` |
| `logicapp-expressions` | `logicapps-expressions` |
| `logicapp-function-app` | `functions-app` |
| `logicapp-grounding` | `governance-grounding` |
| `logicapp-hld-architecture` | `design-hld-architecture` |
| `logicapp-http-api-workflows` | `logicapps-http-api` |
| `logicapp-infra-bicep` | `platform-infra-bicep` |
| `logicapp-lld-authoring` | `design-lld-authoring` |
| `logicapp-lld-build-orchestrator` | `orchestration-lld-build` |
| `logicapp-lld-readiness` | `design-lld-readiness` |
| `logicapp-logging` | `standards-logging` |
| `logicapp-logging-datadog` | `standards-logging-datadog` |
| `logicapp-loops` | `logicapps-loops` |
| `logicapp-mapping-spec` | `design-mapping-spec` |
| `logicapp-migration` | `design-migration` |
| `logicapp-monitoring-operations` | `platform-monitoring-operations` |
| `logicapp-new-workflow` | `logicapps-workflow-new` |
| `logicapp-oauth-token-caching` | `logicapps-oauth-token-caching` |
| `logicapp-performance-limits` | `quality-performance-limits` |
| `logicapp-project-standards` | `standards-project` |
| `logicapp-quality-gates` | `quality-gates` |
| `logicapp-requirements-analysis` | `design-requirements-analysis` |
| `logicapp-sdlc-orchestrator` | `orchestration-sdlc` |
| `logicapp-security-review` | `quality-security-review` |
| `logicapp-settings-connections` | `logicapps-settings-connections` |
| `logicapp-shared-assets` | `standards-shared-assets` |
| `logicapp-shared-workflow` | `logicapps-shared-workflow` |
| `logicapp-skill-governance` | `governance-skills` |
| `logicapp-skill-learning` | `governance-skill-learning` |
| `logicapp-sql-script` | `platform-sql-script` |
| `logicapp-sync-api-proxy` | `logicapps-sync-proxy` |
| `logicapp-traceability-and-testing` | `quality-traceability-testing` |
| `logicapp-transform-csv-flatfile` | `logicapps-transform-csv-flatfile` |
| `logicapp-transform-custom-code` | `logicapps-transform-custom-code` |
| `logicapp-transform-edi-idoc` | `logicapps-transform-edi-idoc` |
| `logicapp-transform-liquid` | `logicapps-transform-liquid` |
| `logicapp-transform-xslt` | `logicapps-transform-xslt` |
| `logicapp-transforms` | `logicapps-transforms` |
| `logicapp-triggers` | `logicapps-triggers` |
| `logicapp-troubleshooting` | `logicapps-troubleshooting` |
| `logicapp-unit-testing` | `logicapps-unit-testing` |
| `logicapp-validate` | `logicapps-validate` |
| `logicapp-watermark-paging-sync` | `logicapps-watermark-paging` |
| `logicapp-workflow-generator` | `logicapps-workflow-generator` |

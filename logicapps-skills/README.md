# integration-skills

> In the repository of the builders this pack is the folder `logicapps-skills/` (`integration-skills/` until 2026-12-25), next to `adf-skills/`. **integration-skills** stays the name it is released and synced under.

Governed **GitHub Copilot** skills, agents, hooks, instructions, prompts and evals for Azure integration projects built from an LLD:
Logic Apps Standard, API Management, Service Bus, Cosmos DB and Azure Functions (plus Bicep, Key Vault / managed identity, CI/CD, logging).

Version 3.0.0 - see [CHANGELOG.md](CHANGELOG.md). Skills follow the [Agent Skills specification](https://agentskills.io/specification).

## How it is used

```
integration-skills (this repo, signed tags)  --Sync-Skills.ps1-->  project repo .github/ (read-only, .skills-lock.json)
        ^                                                                  |
        |  Skill Change Proposals (outer loop: judge, cluster, propose)    |  inner loop per integration:
        +------------------------------------------------------------------+  LLD -> readiness -> decisions (human approves)
                                                                              -> build -> checks -> judges -> Gate B
```

- **Project repos** get `skills/` (without `evals/`), `agents/`, `instructions/`, `prompts/`, `hooks/` and `skills-manifest.json` in `.github/`. Start one from [`templates/integration-scaffold/`](templates/integration-scaffold/README.md).
- **Inner loop** (in the session): agent [`orchestrator`](agents/orchestrator.agent.md), prompt `build-from-lld`, decision store `docs/integrations/<ID>/decisions.md` (skill [`governance-decision-log`](skills/governance-decision-log/SKILL.md)). The agent proposes, a person approves.
- **Hooks** ([`hooks/integration-governance.json`](hooks/integration-governance.json)): guard (preToolUse, fails closed), validate-on-write (postToolUse), completion gate (agentStop), integrity + pending decisions (sessionStart), judge output check (subagentStop), ledger. CI + CODEOWNERS remain the real enforcement.
- **Outer loop** (CI, steps 8-9, [`tools/learn/`](tools/learn/README.md), workflow `outer-loop.yml`): calibrated reasoning-model judge, failure clustering, draft Skill Change Proposal PRs. Tooling and tests are built; the judge runner and the human-labelled calibration set are not, so no judge score counts yet.

## Layout

| Folder | What |
|---|---|
| `skills/<group>-<name>/` | `SKILL.md` (rendered), `references/`, `assets/rules.json` (source), `scripts/`, `evals/` (central only) |
| `agents/` | orchestrator, readiness-reviewer, planner, builder, verifier, product-judge, llm-judge, outer-judge |
| `instructions/` | `*.instructions.md` with `applyTo` (workflows, settings, Bicep, maps, APIM policies, Functions) |
| `prompts/` | build-from-lld, readiness-check, judge-build, review-workflow, reconcile |
| `hooks/` | hook config + `scripts/*.ps1` |
| `evals/` | golden cases (`golden/<ID>/`, `_template/`), `judges/calibration/`, `regressions/`, `baseline.json`, `results/` (git-ignored) |
| `learning/` | `proposals/`, `failure-clusters/`, `promoted-decisions/` |
| `tools/` | `build/` (index, manifest), `eval/`, `governance/` (lint, security, SKILL.md render), `reconcile/`, `sync/`, `learn/` |
| `tests/` | `validator/` fixtures, `hooks/` suite, `learn/` suite (outer-loop tools) |
| `templates/` | `decision-entry.md`, `integration-scaffold/`, `consumer/` |
| `docs/governance/` | assessment, centralization, release and rollback, audit log, [3.0.0 migration](docs/governance/MIGRATION-3.0.0.md) |

## Changing a skill

1. Branch `proposal/<slug>`, edit `skills/<name>/assets/rules.json` (or a hand-written reference / script), add an eval case that reproduces the problem.
2. Run `tools/governance/ConvertTo-SkillMd.ps1`, `tools/build/New-SkillsCatalogIndex.ps1`, `tools/build/New-SkillsManifest.ps1`, then `tools/governance/Test-SkillsLint.ps1`, `Test-SkillsSecurity.ps1` (+ `-SelfTest`), `tests/hooks/Test-Hooks.ps1`, `tests/learn/Test-OuterLoop.ps1`, `tools/eval/Invoke-SkillsEval.ps1`.
3. PR with the Skill Change Proposal template; a skill owner approves; signed tag `vX.Y.Z`; projects re-sync.

## Skills (59)

### Integration design

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`design-decomposition`](skills/design-decomposition/SKILL.md) | design | approved | `logicapp-decomposition` |
| [`design-hld-architecture`](skills/design-hld-architecture/SKILL.md) | design | approved | `logicapp-hld-architecture` |
| [`design-intake`](skills/design-intake/SKILL.md) | design | approved | `logicapp-design-intake` |
| [`design-integration-patterns`](skills/design-integration-patterns/SKILL.md) | design | approved | `logicapp-complex-patterns` |
| [`design-lld-authoring`](skills/design-lld-authoring/SKILL.md) | design | approved | `logicapp-lld-authoring` |
| [`design-lld-readiness`](skills/design-lld-readiness/SKILL.md) | design | proposed | `logicapp-lld-readiness` |
| [`design-mapping-spec`](skills/design-mapping-spec/SKILL.md) | design | approved | `logicapp-mapping-spec` |
| [`design-migration`](skills/design-migration/SKILL.md) | build | approved | `logicapp-migration` |
| [`design-requirements-analysis`](skills/design-requirements-analysis/SKILL.md) | design | approved | `logicapp-requirements-analysis` |

### Logic Apps Standard

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`logicapps-actions-builtin`](skills/logicapps-actions-builtin/SKILL.md) | build | approved | `logicapp-builtin-actions` |
| [`logicapps-actions-connector`](skills/logicapps-actions-connector/SKILL.md) | build | approved | `logicapp-connector-actions` |
| [`logicapps-ado-connector`](skills/logicapps-ado-connector/SKILL.md) | build | proposed | `logicapp-ado-connector` |
| [`logicapps-catalog`](skills/logicapps-catalog/SKILL.md) | build | proposed | `logicapp-catalog` |
| [`logicapps-conditions`](skills/logicapps-conditions/SKILL.md) | build | approved | `logicapp-conditions` |
| [`logicapps-error-handling`](skills/logicapps-error-handling/SKILL.md) | build | approved | `logicapp-error-handling` |
| [`logicapps-expressions`](skills/logicapps-expressions/SKILL.md) | build | approved | `logicapp-expressions` |
| [`logicapps-http-api`](skills/logicapps-http-api/SKILL.md) | build | proposed | `logicapp-http-api-workflows` |
| [`logicapps-loops`](skills/logicapps-loops/SKILL.md) | build | approved | `logicapp-loops` |
| [`logicapps-oauth-token-caching`](skills/logicapps-oauth-token-caching/SKILL.md) | build | approved | `logicapp-oauth-token-caching` |
| [`logicapps-settings-connections`](skills/logicapps-settings-connections/SKILL.md) | build | approved | `logicapp-settings-connections` |
| [`logicapps-shared-workflow`](skills/logicapps-shared-workflow/SKILL.md) | build | proposed | `logicapp-shared-workflow` |
| [`logicapps-sync-proxy`](skills/logicapps-sync-proxy/SKILL.md) | build | approved | `logicapp-sync-api-proxy` |
| [`logicapps-triggers`](skills/logicapps-triggers/SKILL.md) | build | approved | `logicapp-triggers` |
| [`logicapps-troubleshooting`](skills/logicapps-troubleshooting/SKILL.md) | operate | approved | `logicapp-troubleshooting` |
| [`logicapps-unit-testing`](skills/logicapps-unit-testing/SKILL.md) | verify | proposed | `logicapp-unit-testing` |
| [`logicapps-validate`](skills/logicapps-validate/SKILL.md) | build | approved | `logicapp-validate` |
| [`logicapps-watermark-paging`](skills/logicapps-watermark-paging/SKILL.md) | build | proposed | `logicapp-watermark-paging-sync` |
| [`logicapps-workflow-generator`](skills/logicapps-workflow-generator/SKILL.md) | build | proposed | `logicapp-workflow-generator` |
| [`logicapps-workflow-new`](skills/logicapps-workflow-new/SKILL.md) | build | approved | `logicapp-new-workflow` |

### Logic Apps transforms

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`logicapps-transform-csv-flatfile`](skills/logicapps-transform-csv-flatfile/SKILL.md) | build | approved | `logicapp-transform-csv-flatfile` |
| [`logicapps-transform-custom-code`](skills/logicapps-transform-custom-code/SKILL.md) | build | approved | `logicapp-transform-custom-code` |
| [`logicapps-transform-edi-idoc`](skills/logicapps-transform-edi-idoc/SKILL.md) | build | approved | `logicapp-transform-edi-idoc` |
| [`logicapps-transform-liquid`](skills/logicapps-transform-liquid/SKILL.md) | build | approved | `logicapp-transform-liquid` |
| [`logicapps-transform-xslt`](skills/logicapps-transform-xslt/SKILL.md) | build | approved | `logicapp-transform-xslt` |
| [`logicapps-transforms`](skills/logicapps-transforms/SKILL.md) | build | approved | `logicapp-transforms` |

### API Management

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`apim-api-design`](skills/apim-api-design/SKILL.md) | build | proposed | `logicapp-apim-api` |
| [`apim-policies`](skills/apim-policies/SKILL.md) | build | proposed | `logicapp-apim-policies` |

### Azure Functions

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`functions-app`](skills/functions-app/SKILL.md) | build | proposed | `logicapp-function-app` |

### Platform (Bicep, CI/CD, operations)

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`platform-cicd-deployment`](skills/platform-cicd-deployment/SKILL.md) | operate | approved | `logicapp-cicd-deployment` |
| [`platform-infra-bicep`](skills/platform-infra-bicep/SKILL.md) | build | proposed | `logicapp-infra-bicep` |
| [`platform-monitoring-operations`](skills/platform-monitoring-operations/SKILL.md) | operate | approved | `logicapp-monitoring-operations` |
| [`platform-sql-script`](skills/platform-sql-script/SKILL.md) | build | proposed | `logicapp-sql-script` |

### Cross-cutting quality

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`quality-code-review`](skills/quality-code-review/SKILL.md) | verify | approved | `logicapp-code-review` |
| [`quality-documentation`](skills/quality-documentation/SKILL.md) | operate | approved | `logicapp-documentation` |
| [`quality-gates`](skills/quality-gates/SKILL.md) | verify | proposed | `logicapp-quality-gates` |
| [`quality-judging`](skills/quality-judging/SKILL.md) | verify | proposed | new |
| [`quality-performance-limits`](skills/quality-performance-limits/SKILL.md) | verify | approved | `logicapp-performance-limits` |
| [`quality-security-review`](skills/quality-security-review/SKILL.md) | verify | approved | `logicapp-security-review` |
| [`quality-traceability-testing`](skills/quality-traceability-testing/SKILL.md) | verify | approved | `logicapp-traceability-and-testing` |

### Governance

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`governance-decision-log`](skills/governance-decision-log/SKILL.md) | design | proposed | new |
| [`governance-grounding`](skills/governance-grounding/SKILL.md) | design | approved | `logicapp-grounding` |
| [`governance-skill-learning`](skills/governance-skill-learning/SKILL.md) | operate | proposed | `logicapp-skill-learning` |
| [`governance-skills`](skills/governance-skills/SKILL.md) | design | approved | `logicapp-skill-governance` |

### Client standards (overlay)

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`standards-logging`](skills/standards-logging/SKILL.md) | build | approved | `logicapp-logging` |
| [`standards-logging-datadog`](skills/standards-logging-datadog/SKILL.md) | build | approved | `logicapp-logging-datadog` |
| [`standards-project`](skills/standards-project/SKILL.md) | design | approved | `logicapp-project-standards` |
| [`standards-shared-assets`](skills/standards-shared-assets/SKILL.md) | build | proposed | `logicapp-shared-assets` |

### Orchestration (wrapped by agent orchestrator)

| Skill | Phase | Status | Was |
|---|---|---|---|
| [`orchestration-lld-build`](skills/orchestration-lld-build/SKILL.md) | design | proposed | `logicapp-lld-build-orchestrator` |
| [`orchestration-sdlc`](skills/orchestration-sdlc/SKILL.md) | design | approved | `logicapp-sdlc-orchestrator` |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App SDLC Orchestrator (BRD / HLD / LLD -> production) - decision tables

## ORC-DT-triage - Input triage

| input | enterAt |
|---|---|
| Business requirement / BRD / user story / email | Phase 1 |
| HLD / architecture diagram / solution doc | Phase 2 (verify against Phase 1 outputs; create them if missing) |
| LLD / sequence diagram / flowchart / mapping sheet | Step 0.5 readiness gate first (design-lld-readiness), then Phase 3; when the workflows do not exist yet hand Phases 3-6 to orchestration-lld-build (create mode) |
| Approved Design Brief | Phase 4 |
| Existing broken/changed workflow | logicapps-troubleshooting or quality-code-review, then Phase 4 |
| Legacy integration (BizTalk, SSIS, Mule, Boomi, Function) | design-migration then Phase 1 |

## ORC-DT-phases - Phases, artifacts, gates

| phase | name | skills | artifact | gate |
|---|---|---|---|---|
| 1 | Requirements | design-requirements-analysis | docs/requirements/<feature>.md (REQ-/NFR- ids) | G1 user confirms scope + open questions closed |
| 2 | HLD / architecture | design-hld-architecture | docs/architecture/<feature>-hld.md + ADRs | G2 user approves architecture |
| 3 | LLD + data mapping | design-lld-authoring, design-mapping-spec, design-intake, design-integration-patterns, design-decomposition | docs/design/<wf>.md (Design Brief), docs/design/<wf>-mapping.md | G3 Design Brief APPROVED |
| 4 | Build | logicapps-workflow-generator (spec→output, preferred when an LLD spec JSON exists) OR logicapps-workflow-new -> triggers / loops / conditions / builtin / connector / expressions / transforms / error-handling / logging / settings (+ logicapps-catalog for shapes) | workflow folders (src/LogicApp/ reference patterns) or workspace src/<project>/ | each workflow passes logicapps-validate |
| 5 | Security & perf review | quality-security-review, quality-performance-limits | findings table (Design Brief s.12) | G4 no open High findings |
| 6 | Verify | quality-traceability-testing, quality-code-review, quality-gates | traceability table, SpecFlow tests, review report, docs/quality/<wf>-quality-gates.md | G5 zero MISSING, tests built, no Failed quality gate |
| 7 | Document | quality-documentation | README section, runbook, handover | docs match behaviour |
| 8 | Release | platform-cicd-deployment | manifest/pipeline/queue/routing changes, release notes | G6 release checklist signed |
| 9 | Operate | platform-monitoring-operations, logicapps-troubleshooting | alerts, dashboards, runbook | handover accepted |

## ORC-DT-sizing - Scope sizing

| size | phases |
|---|---|
| Small (one source -> one target, linear) | 1-3 collapse into one Design Brief; still run 4, 6, 8 |
| Medium (branches/loops/routing) | all phases, patterns required |
| Large (multiple workflows, shared child flows, new infra) | all phases; Phase 2 ADRs mandatory; one workflow at a time, validate after each |

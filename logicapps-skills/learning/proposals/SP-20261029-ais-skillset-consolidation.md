# Skill Change Proposal SP-20261029-ais-skillset-consolidation

| Field | Value |
|---|---|
| Type | CONSOLIDATION |
| Status | READY-FOR-REVIEW |
| Raised by (agent/person) | GitHub Copilot agent, backlog item B-002 (`docs/backlog/lld-agent-backlog.md`) |
| Project / task context | Competing skill set at `~/.github/skills/{ais-*, lld-analysis, lld-to-ais-build, liquid-map-generation, logic-app-deploy, logic-app-workflow-builder}` vs. the centralized `skills-logicapp` library |
| Skills version in use | skills-logicapp 2.1.0 (unreleased candidate) |
| Affected skills / files | `standards-project`, `standards-logging`, `logicapps-oauth-token-caching`, `orchestration-lld-build/assets/capabilities.json`, `logicapps-catalog/assets/catalog/*.json` (informational only - no file edits proposed here, see Section 4) |
| Affected projects / workflows | Any new LLD build; agent/skill selection at task start |
| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |
| Proposed version bump | none (no skill.json edits yet - see Section 4 recommendations) |

## 1. Problem / gap
Two skill sets exist that both claim to turn an LLD into a Logic Apps Standard / APIM / test solution, both derived from the same Mars AIS reference repo (`magento-petc-transactionalhistory-sys`):
- `skills-logicapp` (this repo, centralized, JSON-only, 49 skills, orchestrator-driven, versioned/governed).
- `~/.github/skills/*` (user/home-scoped Markdown skills: `ais-naming-conventions`, `ais-repo-scaffold`, `ais-logicapp-workflow-pattern`, `ais-apim-api-pattern`, `ais-integration-tests`, `lld-analysis`, `lld-to-ais-build`, `liquid-map-generation`, `logic-app-deploy`, `logic-app-workflow-builder`).

Without a single source of truth, an agent can pick either set for the same request ("build this LLD"), producing different folder layouts, naming and logging contracts for the same reference pattern, and the home-scoped set is not governed (no integrity check, no versioning, no validator, no catalog evidence tiers).

## 2. Evidence (comparison)
| Area | `~/.claude/skills` (ais-*) | `skills-logicapp` | Verdict |
|---|---|---|---|
| Naming grammar (repo, ShortAssetName, resource names, env matrix, `marsis` platform) | `ais-naming-conventions/SKILL.md` | `logicapps-settings-connections` (`kv-marsis-np-eu2-01`), `apim-api-design`/`apim-policies` (`<ShortAssetName>-*` named values), `design-intake/references/magento-petc-slsae-landscape.md` (`apim-marsis-<env>-<region>-<instance>`) | **Covered** - same grammar already generalized into skills-logicapp as Profile A |
| Repo/project scaffold (manifest.yml, five env settings, APIM/Swagger/Policies folders, designer workspace files) | `ais-repo-scaffold/SKILL.md` | `standards-project` (folder layout, five settings files), `logicapps-workflow-generator` (`New-LogicAppFromSpec.ps1` emits the same layout under `src/<project>/`) | **Covered**, different target location (workspace `src/<project>/`, not a brand-new sibling repo/workspace per LLD) - see gap (a) below |
| Workflow shell (Initialize_LoggingData, Try/Catch, logger stages, HIPConfig lookup, cached OAuth) | `ais-logicapp-workflow-pattern/SKILL.md` | `standards-project` (STD-07 Try/Catch), `standards-logging` (Common Azure Logger contract), `logicapps-oauth-token-caching` (token-caching child workflow), `orchestration-lld-build/assets/capabilities.json` `capability:enterprise-lookup` (generic lookup capability) | **Mostly covered** - see gaps (b) and (c) below |
| APIM front door (Swagger x5, policies, named values, pipeline config) | `ais-apim-api-pattern/SKILL.md` | `apim-api-design` (`contract.provides: artifact:apim-api`), `apim-policies` | **Covered** |
| Integration tests (SpecFlow Feature/Step, shared TestFramework) | `ais-integration-tests/SKILL.md` | `quality-traceability-testing`, `artifact:integration-tests` in capabilities.json | **Covered** |
| Orchestration (LLD -> build order -> gates) | `lld-to-ais-build/SKILL.md`, `lld-analysis/SKILL.md` | `orchestration-sdlc`, `orchestration-lld-build`, `design-intake` | **Covered**, skills-logicapp adds capability-map routing, resume-by-hash, gap intake and shared-asset reuse not present in the home-scoped set |
| Liquid map generation | `liquid-map-generation/SKILL.md` | `logicapps-transform-liquid`, `design-mapping-spec` | **Covered** |
| Deploy | `logic-app-deploy/SKILL.md` | `platform-cicd-deployment` | **Covered** |

## 3. Genuine gaps found (not yet in skills-logicapp)
(a) **Per-LLD isolated workspace scaffold.** `ais-repo-scaffold` creates a brand-new sibling repo + `.code-workspace` + `.vscode/extensions.json` + designer-ready `local.settings.json`/`.funcignore` per LLD ("one LLD = one new repo = one new VS Code workspace"). skills-logicapp instead places generated projects under a shared workspace `src/<project.name>/` (see `/memories/repo/skills-logicapp-conventions.md`). This is a **deliberate, already-made repo convention**, not a bug - no change proposed; recorded here only so the difference is not rediscovered as a defect.

(b) **Logger stage granularity differs between two "observed" references.** `ais-logicapp-workflow-pattern` documents a 7-stage logger contract (`Consumed, Transformed, Processed, Received, <Source>_Transformed, Delivered, Error`) with paired `Terminator-Start/End` Compose actions and dotted field names (`correlations.correlationId|businessId|messageId`, `businessApplicationName.current|previous`, `technicalMarker`). `standards-logging` (skills-logicapp, status `approved`) documents a 3-point contract (Received/Delivered/Error) with different field names (`messageId`, `logicAppName`, `businessId` as top-level keys, `additionalProperties.TerminalState|ProcessingState|DeliveryStatus`). Both are marked "observed"/"verified" against (possibly different versions of) the same Common Azure Logger service. **Do not merge field names without new designer-export evidence** (`governance-skill-learning` / `skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1`) - a Logger contract is exactly the kind of catalog fact that must be reconciled with verified evidence, not copied between skill sets. Recommend the skill owner run `Add-SkillKnowledge.ps1` against a current designer export of a Logger call the next time one is built, to settle which contract (or whether both are valid per consuming app) is current.

(c) **HIPConfig lookup - exact field names.** `capability:enterprise-lookup` in `orchestration-lld-build/assets/capabilities.json` already generalizes "call an enterprise lookup / cross-reference API"; it does not carry the specific verified field names (`HIPConfig_LookupURL`, `Lookup_DatabaseName`, `LookupURL_Operation`, `LookupURL_SubKey`, `…-LookupAPI.liquid` output shape `{lookUpValues, value}`) that `ais-logicapp-workflow-pattern` documents as observed-in-reference. Low risk, additive: recommend the skill owner add these as a `verifiedInRepo` example under `logicapps-catalog/assets/catalog/patterns.json` (pattern `enterprise-lookup.hipConfig`) via the normal catalog-addition flow, not as a capabilities.json schema change.

(d) **Cosmos DB as a token-cache store.** `logicapps-oauth-token-caching` (`OAU-DT-cache`) lists Table/Blob/Redis/APIM cache but not Cosmos DB + local `Encrypt`/`Decrypt` `InvokeFunction` (observed in `wf-Caching-OAuth`). Low risk, additive: recommend adding a `Cosmos DB (custom code encrypt/decrypt)` row to `OAU-DT-cache` the next time this skill is revised.

## 4. Proposed change (this proposal)
No `skill.json` edits are made by this proposal - gaps (b)-(d) touch an **approved** skill's verified contract (`standards-logging`) or require fresh verification evidence, which this agent session does not have (no new designer export). Per `governance-skills`, skills content changes go through a reviewed proposal with evidence, not an unreviewed merge. What this proposal *does* recommend, effective immediately, with no file changes required:
1. **Use `skills-logicapp` as the single skill set for all new LLD/AIS Logic App work** in this workspace and in any Copilot/Claude agent session. `orchestration-sdlc` / `orchestration-lld-build` supersede `lld-to-ais-build` for build-the-whole-thing requests.
2. **Do not delete `~/.github/skills/ais-*` etc.** - they are user home-scoped (outside this repo and outside version control here) and remain useful as reference/evidence source for gaps (b)-(d) above. Retiring them (removing them from the user's global skill search path) is a user decision outside this repo's governance; this proposal only changes which set is *selected* for Logic App / AIS work going forward.
3. When gap (b), (c) or (d) work is picked up, run it through `governance-skill-learning` (`skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1`) with real evidence, not a straight copy from the `ais-*` Markdown.

## 5. Impact and compatibility
No breaking change; no skill.json, catalog or manifest files touched. Informational/governance only.

## 6. Risk / security
None - no code or contract changes. Avoids silently importing an unverified Logger field-name contract over an approved one.

## 7. Reviewer decision (owners fill)

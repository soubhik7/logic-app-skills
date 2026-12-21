# Changelog

## Unreleased

- **PII gate fixes (LBO-12), from the 2026-12-21 privacy review.** `Invoke-LldPiiRedaction.ps1`: on PowerShell 7 (`pwsh`, what the hooks and agents run) the table pass never ran - `-split ..., -1` means "split from the end" there and returned the whole LLD as one line - so names in Author / Owner / Name+Role table columns were left in; now `-split ..., 0`. `Guard-GovernedFiles.ps1` (project repos): the original LLD under `docs/integrations/<ID>/lld/**` is now refused to read tools and shell commands too, not only to edits (the redaction script and hash commands may still name it; the scaffold `_template` is exempt). Scaffold: `lld/original/*` and `lld/confidential-terms.txt` are gitignored. `tools/build/New-SkillsManifest.ps1` skips `.DS_Store` / `Thumbs.db` / `desktop.ini`. `tests/hooks/Test-Hooks.ps1`: 9 new guard cases, all 95 pass (pwsh 7.4.6). `skills-manifest.json` regenerated.

- **Outer loop tooling (roadmap steps 8-9), central repo only; no skill, agent or hook content changed, so the manifest is unaffected.** New `tools/learn/`: `Get-LedgerRuns.ps1`, `Test-JudgeCalibration.ps1`, `Invoke-OuterJudge.ps1` (Prepare / Grade), `Group-Failures.ps1`, `New-SkillChangeProposal.ps1`, `OuterLoopLib.ps1`; suite `tests/learn/Test-OuterLoop.ps1` (56 checks, required in `ci.yml`); manual workflow `.github/workflows/outer-loop.yml` (calibrate / judge / optional draft PRs); `evals/judges/calibration/` and `evals/regressions/` documented. Judge scores count only after calibration (JDG-06): `pass_agreement` and `fail_agreement` >= 0.9 on a human-labelled set, same judge model, different family than the builder, stored result invalidated when the judge agent, rubric references, verdict schema or calibration set change. Judge output is treated as data: attribution must name an existing `<skill>/<rule-id>` or becomes `gap`, evidence is masked and cut, proposals start `DRAFT-UNVERIFIED` and never edit a rule. **Not built:** the judge runner (model call) and the labelled calibration set, so no score counts yet. Run with a PowerShell runtime; the suite passes on pwsh 7.7.1 (macOS), CI on a hosted runner not yet seen.

- **Logger Http calls run in parallel with the business flow (LOG-14, GEN-06, ERR-07, CON-06).** Received shares the runAfter of the first business action (unchanged). Delivered now runs after the last business action, parallel to Complete (was: after Complete). In Catch, `Condition-Check_Recoverable_Error` (and the non-recoverable Complete) now run after `Format_Errors`, parallel to the error logger (was: after `Handle_Logger_Function_Error-Error`, a Compose that is SKIPPED on a normal run); `Terminate` waits for both. Generator `New-LogicAppFromSpec.ps1`, catalog trees and golden `expected/` (I002659A `wf-ASB2Solace-JournalEntry`, I003797 `wf-ASBToSolace-Publish`) updated; the golden cases stay, only their runAfter edges changed - re-run `tools/eval/Invoke-SkillsEval.ps1` and review the baseline diff.

## 4.2.0 - 2026-12-11

Skills aligned with the company Logic Apps guideline documents (review `docs/security/GUIDELINE-COMPLIANCE-REVIEW-2026-12-11.md`; proposal `learning/proposals/SP-20261211-guideline-alignment.md`). Edited without a PowerShell runtime: CI must run the validator fixtures, `Test-SkillsLint.ps1`, `New-SkillsManifest.ps1 -Check` and `Invoke-SkillsEval.ps1` before merge.

- **Child workflow calls (DEC-11, SW-07, CFG-14):** a synchronous parent whose child logs calls the child with an Http action to an app-setting URL whose sig is `##replace-signature##` (the release pipeline injects the signature); the child answers early. The Workflow action stays for full end-to-end dependencies. New catalog entry `action.http.childWorkflow`.
- **Trigger concurrency gate (TRG-16):** Service Bus and Recurrence triggers need `concurrency.runs` 1-30 and `maximumWaitingRuns` >= 1 (central pipeline rule). The validator now errors on it and warns on Recurrence runs other than 1.
- **Platform settings (CFG-13, SEC-05):** the Guardrails list (AzureWebJobsStorage, WEBSITE_CONTENT*, WEBSITE_RUN_FROM_PACKAGE, FUNCTIONS_*, APP_KIND, Application Insights keys, logging/sampling overrides ...) is never deployed. The validator errors on these keys in the five settings files and warns on other `WEBSITE_*` keys.
- **Logger payload (LOG-06, LOG-13):** the payload is sent once, at Message Received; Delivered and Error send `message: null` unless the spec keeps a distinct version (`logging.deliveredMessageExpression`). Blob index tag values stay within 256 characters; the generator cuts the error message with `take(..., 256)`. Golden expectations still carry the payload at all three points: re-run `tools/eval/Invoke-SkillsEval.ps1`, review, `-UpdateBaseline`.
- **New rules:** CON-15 (SharePoint through Graph + managed identity + Sites.Selected, connector only with an exception DEC), SEC-04, HTTP-11 (`-v2` versioning of HTTP workflows), LBO-14 (10-15 workflows per Logic App; validator warns above 15), STD-22 (resource, secret, container and topic naming).
- **Instructions:** `logicapps-workflow` and `logicapps-settings` instructions now cite rule ids instead of restating rules (the previous draft inverted the dead-letter rule and listed platform settings to deploy).
- **Descriptions:** 18 descriptions sharpened; offline activation `logicapps-*` 26/26 at threshold (was 11/26), all skills 43/59 (was 26/59), no clashes; `evals/baseline-activation.json` updated.
- **Validator fixtures:** `12-fail-trigger-concurrency-gate`, `13-fail-platform-settings-guardrail`.
- **Open decisions (unchanged rules until owners decide):** ERR-05 vs DLQ standard (403, status-less connectivity failures), MaxDeliveryCount 2, stateful default, queue environment suffix - see the proposal, section 7.
- Housekeeping: a real non-prod vault name in `logicapps-settings-connections` notes replaced by a placeholder; `skills-manifest.json` regenerated (it was also stale for `Invoke-LldPiiRedaction.ps1`).

## 4.1.1 - 2026-12-01

- Recoverable list confirmed by the user: dead-letter on root-cause statusCode **401, 429, 500, 502, 503, 504**, complete everything else (including failures without a statusCode). **408 removed** (it was taken from the SF build). ERR-05 also warns that comparing the numeric statusCode with a quoted string (`equals(..., '500')`) never matches. Updated: logicapps-error-handling, logicapps-conditions, catalog cond.pattern.recoverableError and pattern.sbDisposition, generator condition.

## 4.1.0 - 2026-12-01

Generator and logging aligned with the company reference builds and the Solace Publishing Application Header Standard (S/4 ASAPIO). Decisions: user, 2026-12-01 (see `learning/proposals/SP-20261201-generator-company-context.md`).

- **Logging context (GEN-07, LOG-12, LOG-02):** chained workflows read the context from the Service Bus message (`userProperties`, `correlationId`); the first workflow of a chain sets it from the LLD (`logging.prevBusinessAppName`, `prevTechAppName`, `source`, `scope`, `correlationIdExpression`) and app settings. Only `environment`, `mediaType`, `segment` (+ `currentBusinessAppName` for the first workflow) are app settings; per-entity logger settings (`<E>-MediaType` ...) are gone and `logging.entity` is deprecated. `currentTechAppName` = `WEBSITE_SITE_NAME`. `Set_SourceData` stays, as a blank string.
- **Context propagation (GEN-08):** every Service Bus `sendMessage` gets the context `userProperties` and the unchanged correlation id; new step kind `solacePublish` sends the 9 mandatory lowercase Solace headers (+ optional file name, custom value, publisher environment). `pattern.solace.restPublish` and CON-13 corrected to the policy (4.0.0 had copied the build: mixed-case names, no delivery mode, no business segment).
- **Session queues:** trigger type `serviceBusQueueSession` (generator, spec schema, capability `trigger:serviceBusQueueSession` with readiness facts), settled with `completeMessageInSession` / `deadLetterMessageInSession`; the three operations added to `verified-registry.json` (evidence: SF build).
- **Settings (GEN-10 procedure step 4, CFG-11, CFG-12):** settings files are written after the workflows and contain every `@appsetting` used; SFTP settings `<interfaceId>-Sftp-*` with Username/PrivateKey as Key Vault references; interface-specific settings prefixed with the interface id. The validator ignores Azure's `WEBSITE_*` settings.
- **Map stubs (GEN-10):** missing Liquid/XSLT maps are written to `Artifacts/Maps` as stubs that fail on purpose, and listed as TODO.
- **Defaults:** Service Bus trigger concurrency 5 (TRG-03, GEN-11), stateful unless asked (STD-15), workflow names `wf-<Source>To<Target>-<Entity>-<Action>` (STD-21), one project per Logic App resource (GEN-09, LBO-13). Generator decision table retry text corrected to 5 x PT10S.
- Golden cases: expect fewer validator errors (settings, maps) and more generator TODOs (LLD values for the first workflow that the case specs do not carry yet). Review, then `Invoke-SkillsEval.ps1 -UpdateBaseline`.

## 4.0.0 - 2026-12-01

Breaking: mandatory error-handling rule ERR-05 changed (which failures are dead-lettered) and the Catch action `Format_Error_Message` is renamed `Format_Errors`. Source: company reference builds P2F (LLD AIS I004405A/I004406A/I004408A/I004409A/I005381A/I005383A, 7 workflows) and SF (LLD AIS MST 101 Customer Account, 2 workflows) in `company-inputs/reference-builds`. Proposal: `learning/proposals/SP-20261201-company-reference-builds.md`.

- **Datadog = Common Logger.** An LLD that says logs/errors go to Datadog now routes to `standards-logging` (the Common Logger via APIM forwards to Datadog). `standards-logging-datadog` is only for a direct Datadog intake call that the Design Brief explicitly decides (DDG-01, descriptions, `standards-project` skill map and notes, `orchestration-lld-build` LBO-DT-sections, catalog `endpoint.datadogLogsIntake`, `pattern.logging.datadog`).
- **Business HTTP retry 5 x PT10S** (was 3 x PT10S), Profile A: STD-10, ERR-DT-retry, catalog `setting.retryPolicy`, `rule.R6`, generator default. Profile B guidance unchanged.
- **Catch action renamed `Format_Error_Message` -> `Format_Errors`** (name used by all 9 reference builds): ERR-01, ERR-03, LOG-10, generator rules + `New-LogicAppFromSpec.ps1`, catalog actions/expressions/expression-functions/patterns/snippets.
- **Recoverable errors (ERR-05):** recoverable = root-cause statusCode 401, 408, 429, 500, 502, 503, 504 -> Dead-letter; everything else -> Complete. Was: non-recoverable = 400 / badrequest / transform. Updated in `logicapps-error-handling`, `logicapps-conditions`, catalog `cond.pattern.recoverableError`, `pattern.sbDisposition`, `setting.retryPolicy` pitfalls, and the generator (`Condition-Check_Recoverable_Error` now has Dead-letter in the true branch, Complete in else).
- **New patterns (verifiedInRepo from the reference builds):** `trigger.serviceBus.queueSession`, `op.serviceBus.completeMessageInSession`, `op.serviceBus.deadLetterMessageInSession`, `pattern.solace.restPublish`, `pattern.baiLookup.asObject`; rules TRG-15 (session queues), CON-13 (Solace REST publish), CON-14 (BAI lookup asObject); ERR-04 mentions session settlement.
- Kept as the standard where the reference builds are inconsistent (decided 2026-12-01): logger retry none, Handle_Logger_Function_Error-* isolation, base64 `message`, TerminalState / DeliveryStatus values.
- Golden cases I002659A / I003797 were generated with the old Catch names and recoverable branches: re-run `tools/eval/Invoke-SkillsEval.ps1`, review the structural diff and update the baseline (`-UpdateBaseline`).

## 3.0.0 - 2026-11-26

Breaking: new repository layout (integration-skills), GitHub Copilot only (D1-D11).

- Skills follow the Agent Skills spec: `skills/<group>-<name>/SKILL.md` + `references/` + `assets/` (`rules.json` = former `skill.json`, the source SKILL.md is rendered from) + `scripts/`. Render with `tools/governance/ConvertTo-SkillMd.ps1`.
- 57 skills renamed to `<group>-<name>` (table below); data moved into the owning skill's `assets/`; runtime scripts moved from `tools/` into the owning skill's `scripts/` so projects receive them.
- New skills: `governance-decision-log` (decision store, Add-DecisionEntry.ps1, Invoke-DecisionReconciliation.ps1), `quality-judging` (verdict schema, NFR catalogue, LLM rubric).
- Agents ported from `.claude/agents` to `agents/*.agent.md` (orchestrator, readiness-reviewer, planner, builder, verifier) plus product-judge, llm-judge, outer-judge.
- Hooks ported to Copilot format (`hooks/integration-governance.json` + `hooks/scripts/`): guard (preToolUse, fails closed), validate-on-write (postToolUse, additionalContext), completion gate (agentStop), session context + integrity (sessionStart), judge output check (subagentStop), ledger (userPromptSubmitted, sessionEnd, errorOccurred).
- `instructions/` (applyTo) and `prompts/` added. `harness/` -> `evals/` (golden cases with `input/` and `acceptance.json`), `governance/` -> `docs/governance/` + `learning/proposals/`, central CI -> `.github/workflows/ci.yml`.
- `skills-manifest.json` schemaVersion 2 covers every synced file (skills without evals, agents, instructions, prompts, hooks); `Sync-Skills.ps1` installs into `.github/` and keeps `project-*` files.
- `src/LogicApp/wf-Comprehensive-OrderProcessing` moved to `samples/` (fails the validator, finding F6).
- Paths: `docs/build/<id>/` -> `docs/integrations/<ID>/`.
- Per-skill evals (D6): every skill has `evals/activation.json` (should / should_not incl. near-miss prompts); the 15 core skills also have `product.json`, `nfr.json`, `rubric.md` and `fixtures/` (deterministic graders tied to rule and NFR ids; `tool` cases run without a model). Runner `tools/eval/Invoke-SkillEvals.ps1` (`check`, `activation`, `grade`, `tools`, `selftest`); offline activation baseline in `evals/baseline-activation.json`. Sets are `reviewStatus: draft` until a skill owner reviews them.

| 2.x name | 3.0.0 name |
|---|---|
| `logicapp-apim-api` | `apim-api-design` |
| `logicapp-apim-policies` | `apim-policies` |
| `logicapp-decomposition` | `design-decomposition` |
| `logicapp-hld-architecture` | `design-hld-architecture` |
| `logicapp-design-intake` | `design-intake` |
| `logicapp-complex-patterns` | `design-integration-patterns` |
| `logicapp-lld-authoring` | `design-lld-authoring` |
| `logicapp-lld-readiness` | `design-lld-readiness` |
| `logicapp-mapping-spec` | `design-mapping-spec` |
| `logicapp-migration` | `design-migration` |
| `logicapp-requirements-analysis` | `design-requirements-analysis` |
| `logicapp-function-app` | `functions-app` |
| `logicapp-grounding` | `governance-grounding` |
| `logicapp-skill-learning` | `governance-skill-learning` |
| `logicapp-skill-governance` | `governance-skills` |
| `logicapp-builtin-actions` | `logicapps-actions-builtin` |
| `logicapp-connector-actions` | `logicapps-actions-connector` |
| `logicapp-ado-connector` | `logicapps-ado-connector` |
| `logicapp-catalog` | `logicapps-catalog` |
| `logicapp-conditions` | `logicapps-conditions` |
| `logicapp-error-handling` | `logicapps-error-handling` |
| `logicapp-expressions` | `logicapps-expressions` |
| `logicapp-http-api-workflows` | `logicapps-http-api` |
| `logicapp-loops` | `logicapps-loops` |
| `logicapp-oauth-token-caching` | `logicapps-oauth-token-caching` |
| `logicapp-settings-connections` | `logicapps-settings-connections` |
| `logicapp-shared-workflow` | `logicapps-shared-workflow` |
| `logicapp-sync-api-proxy` | `logicapps-sync-proxy` |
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
| `logicapp-new-workflow` | `logicapps-workflow-new` |
| `logicapp-lld-build-orchestrator` | `orchestration-lld-build` |
| `logicapp-sdlc-orchestrator` | `orchestration-sdlc` |
| `logicapp-cicd-deployment` | `platform-cicd-deployment` |
| `logicapp-infra-bicep` | `platform-infra-bicep` |
| `logicapp-monitoring-operations` | `platform-monitoring-operations` |
| `logicapp-sql-script` | `platform-sql-script` |
| `logicapp-code-review` | `quality-code-review` |
| `logicapp-documentation` | `quality-documentation` |
| `logicapp-quality-gates` | `quality-gates` |
| `logicapp-performance-limits` | `quality-performance-limits` |
| `logicapp-security-review` | `quality-security-review` |
| `logicapp-traceability-and-testing` | `quality-traceability-testing` |
| `logicapp-logging` | `standards-logging` |
| `logicapp-logging-datadog` | `standards-logging-datadog` |
| `logicapp-project-standards` | `standards-project` |
| `logicapp-shared-assets` | `standards-shared-assets` |


Versioning: MAJOR = breaking change to a mandatory rule/registry meaning; MINOR = new skill/section/registry additions; PATCH = corrections.
Every release is a signed/protected git tag `vX.Y.Z`; projects pin a tag in `.skills-lock.json`.

## 2.2.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`). Regenerate `logicapp-catalog/index.json` and `skills-manifest.json`; publish the treeHash in the release note. Not breaking: additive rules/examples/notes only.
- B-414: `logicapp-transform-liquid` updated from comparing the Copilot-generated `src/Magento/Artifacts/Maps/magento-salesorder-outbound.liquid` draft against the validated `src/Magento/EOSMagento-S4-Recalculation-OutboundMapping.liquid` map. Rule LIQ-03 now lists `DividedBy`, `Times`, `Remove`, `Slice` as additional verified filters and states there is no `Divide` filter (the draft used `Divide` for GRM->KG conversion, flagged by its own comments as untested). New rule LIQ-14 (must): reuse a validated sibling map's business logic in full instead of stubbing it with a `warnings[]` entry/skipped category (the draft skipped TAP/TAPF and left TANN renumbering unimplemented). New rule LIQ-15 (must): normalise case (`Downcase`) before comparing enumerated business codes (weight UoM, error type, credit-management status) - the draft used exact-case comparisons. New examples `LIQ-EX-filters2` and `LIQ-EX-renumber` and a "Verified in this repo" note cite the validated Magento map as a third reference source alongside the Mars and StarterKit maps.

## 2.1.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`, `governance/proposals/SP-20261028-lld-build-orchestrator.md`). Regenerate `logicapp-catalog/index.json` and `skills-manifest.json`; publish the treeHash in the release note. Not breaking: `contract` is optional.
- New skill `logicapp-lld-build-orchestrator` (`proposed`): LLD -> solution spec (+ workflow specs) -> Gate A -> capability map and build plan -> build each artifact with its builder skill -> validate -> Gate B build report. Create mode only (rule LBO-01: never overwrite an existing workflow/artifact; LBO-02: nothing built before Gate A). Update of existing workflows is out of scope for this release.
- Capability routing: `logicapp-lld-build-orchestrator/capabilities.json` (capability vocabulary); optional `contract { provides, modes, entrypoint, produces, validator }` in `skill.schema.json`; contracts added to 26 builder/pattern skills; `index.json` carries the contracts. Adding a skill to the orchestrator = contract + index regeneration.
- New schema `logicapp-lld-build-orchestrator/spec/solution-spec.schema.json` (typed artifacts with `lldRefs`, open questions, assumed defaults, provisioning) and synthetic example `spec/examples/invoice-queue-to-api.solution.json`.
- `tools/New-LogicAppFromSpec.ps1` fixes: runs on Windows PowerShell 5.1 without `-Root` (empty `$PSScriptRoot` in param defaults); a catalog entry without `codeView` now gives a TODO placeholder (GEN-01) instead of crashing. Known open bug: Profile A Catch for non-Service-Bus triggers references `Condition-Check_Recoverable_Error` (validator error).
- New tool `tools/Get-CapabilityMap.ps1`: derives required capabilities (artifact type + workflow spec + explicit), reports COVERED / PARTIAL / GAP per capability, builder per artifact and build order; exit 1 invalid spec, exit 2 target already exists.
- `logicapp-sdlc-orchestrator`: LLD triage row hands Phases 3-6 to the new skill when the workflows do not exist yet.
- Tooling: `Test-SkillsLint.ps1` checks contracts against the vocabulary and the orchestrator assets; `New-SkillsCatalogIndex.ps1` emits `contract`; `Test-SkillsSecurity.ps1` anchors LBO-01/LBO-02. Index regenerated (it was stale since 2.0.0).
- Known GAPs surfaced by the map (no provider yet): `artifact:sql-script`, `capability:pgp-encrypt-decrypt` (`artifact:apim-api` now has a provider, see below).
- `tools/New-LogicAppFromSpec.ps1` fixes found by the I002659A build (example specs re-validated: 0 errors, 0 warnings; validator fixtures OK):
  - First business step ran after `Handle_Logger_Function_Error-Start` (only runs when the logger fails) so every business step was skipped on a normal run; it now runs after the last non-logger action (ERR-07, GEN-06).
  - `secretSettings` without a default value were never written to the settings files; they are now always emitted as Key Vault reference placeholders (GEN-04).
  - Profile A Catch for non-Service-Bus triggers referenced the missing `Condition-Check_Recoverable_Error` (validator error) - fixed (closes the known open bug above).
  - `sftpFileAdded` trigger now applies `folderSetting` and `connectionKey`.
  - New optional spec fields (`workflow-spec.schema.json`): `logging.messageExpression` (default unchanged: full payload; set it when the LLD forbids logging the payload), `logging.source`, `logging.destination`, `logging.businessMarkers {received, delivered, error}`, `serviceBus.deadLetterDescription`.
- Open skill gaps from I002659A (not yet changed): `liquid` / `xslt` step kinds not implemented in the generator (use `raw` with the catalog shape); `http` step kind cannot express Basic / managed-identity auth or an expression path; catalog has no codeView for `op.sftp.getFileContent` / `op.sftp.deleteFile`; no managed-identity Service Bus connection shape; no reference `queue.json` shape in logicapp-settings-connections; logicapp-transform-liquid should state that DotLiquid `Replace` takes a regex pattern.
- Capabilities `connector:solace` (Solace REST publish) and `capability:enterprise-lookup` (lookup / cross-reference API) added with intake questions; registry entries `asset.bai-enterprise-lookup` (APIM API, gap intake I002659A Q5) and `asset.solace-rest-api` (Solace REST API via HTTP action + Basic auth), both status `proposed`. Known tool issue: `Add-AssetKnowledge.ps1` overwrites a same-day proposal for the same solution instead of appending (earlier entries restored by hand).
- Capability `capability:servicenow-incident` added (with intake questions). First registry entries from the Lucernex gap intake: `asset.pgp-crypto-api`, `asset.mars-global-logger-incidents` (status `proposed`, `governance/proposals/SP-20261028-asset-i002659a.*`).
- New skills `logicapp-apim-api` (`proposed`; provides `artifact:apim-api`) and `logicapp-apim-policies` (`proposed`; provides new capability `pattern:apim-policy`): APIM front door for a Logic App Request workflow - Swagger per environment, API-level and per-operation policy XML (query/body guard, validate-jwt + scope, rewrite to the trigger invoke URL, Authorization stripped), named values (sig Key Vault backed), APIM_Config/Operations.json, consistency check, manual-steps list. Rules APIMA-01..10 and APIMP-01..10; anchors APIMA-01/02 and APIMP-01 (no secret values, no overwrite). Create mode, manual (no entrypoint tool yet). Orchestrator build table row for `apim-api` updated; `sql-script` remains a GAP. Governance: `governance/proposals/SP-20261029-apim-skills.md`.#
- New skill `logicapp-unit-testing` (`proposed`): offline unit tests - test-case matrix (UT-DT-matrix), MSTest workflow tests with mocked trigger/actions, DotLiquid/XSLT map tests, report. Provides `artifact:unit-tests` (new capability and solution-spec artifact type, build rank 6). Rules UT-01..UT-10; anchors UT-01/UT-06. Framework API names are marked UNVERIFIED until reconciled with a VS Code generated sample.
- New skill `logicapp-shared-assets` (`proposed`): registry `assets.json` + `schema/asset.schema.json` of existing reusable assets (functions, shared workflows, APIM APIs, SQL objects) by capability. Rules SA-01 (no secret values) and SA-02 (never assume an asset exists) are anchored.
- Gap intake: `Get-CapabilityMap.ps1 -OutDir` writes `gap-intake.json` (generic questions + per-capability `intake` questions from `capabilities.json`; earlier answers kept), counts approved/proposed assets as COVERED/PARTIAL, lists reuse candidates and REUSE artifacts (`reuseAsset` in the solution spec). New tool `tools/Add-AssetKnowledge.ps1`: answered intake -> proposal in `governance/proposals/`; `-Apply` (central repo only) adds existing assets as `proposed` and new-asset requests as `planned`; secret patterns and URL setting values are rejected, all-or-nothing. Orchestrator rule LBO-09 (ask every GAP before Gate A).
- Output-location convention changed: `tools/New-LogicAppFromSpec.ps1` and the build orchestrators now write generated Logic App projects to the workspace-level `src/<project.name>/` (sibling of `skills-logicapp/`, one top-level folder per LLD/project, e.g. `src/lucernex-journalentry/`) instead of `skills-logicapp/generated/<project.name>/`. Skills themselves (`skill.json`, catalog, tools) stay in `skills-logicapp/`; only generated artifacts move. Existing output already under `skills-logicapp/generated/lucernex-journalentry/` is left in place (not migrated).
- LLD readiness gate (backlog E0/E1, `docs/backlog/lld-agent-backlog.md` B-001..B-106): new skill `logicapp-lld-readiness` (`proposed`, provides `check:lld-readiness`, entrypoint `tools/Test-LldReadiness.ps1`) classifies every workflow in an LLD into an integration pattern (file-to-queue, api-to-queue, sync-proxy, scheduled-pull, pub-sub; LLDR-DT-pattern, verified against the I002659A Lucernex and I003797 Teta builds) and checks each pattern's mandatory capabilities against new `capabilities.json` `requiredFacts` (schema `logicapp-lld-build-orchestrator/spec/capabilities.schema.json`; 84 facts across all 30 artifact/trigger/connector/transform capabilities plus the 3 asset-shaped `capability:*` entries, each with id/description/severity BLOCKER-MAJOR-MINOR/lldSectionHint/questionTemplate/assumedDefaultAllowed). New schemas `spec/questions.schema.json` and `spec/readiness-input.schema.json`; example `spec/examples/lucernex-readiness-input.json`. Wired as step 0.5 of `logicapp-sdlc-orchestrator` and step 0c of `logicapp-lld-build-orchestrator` (new rule LBO-10: do not extract a solution spec while a BLOCKER fact is open). Tool exit codes: 3 = open BLOCKER (stop), 1 = open MAJOR (Gate A may proceed with open questions listed), 0 = ready, 2 = invalid input. Re-running preserves every previously answered/assumed/out-of-scope `questions.json` row (rule LLDR-04).
- Governance: `README.md` stale "APIM and SQL show as GAP" line corrected (APIM has had a builder skill since `logicapp-apim-api`; only `sql-script` remains a GAP). `governance/proposals/SP-20261029-ais-skillset-consolidation.md`: informational review of the competing `~/.claude/skills` (ais-*) set - confirms skills-logicapp already generalizes its naming/APIM/test patterns, flags two gaps for a future evidence-based proposal (Common Azure Logger stage/field reconciliation, HIPConfig lookup + Cosmos token-cache catalog additions).


## 2.0.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`). BREAKING: skills are JSON-only. Regenerate `logicapp-catalog/index.json` and `skills-manifest.json`; publish the treeHash in the release note. Consumers must update `copilot-instructions` (use `copilot-instructions.template.md`) because `SKILL.md` no longer exists.
- Removed all 45 `SKILL.md` files. `skill.json` is the only skill format (fewer tokens, no text/JSON drift). Each `skill.json` now has `description` (required, <= 1024 chars), `notes[]` (prose that was not a rule) and no `source.sha256`. 28 SKILL.md-only code blocks moved to `logicapp-catalog/catalog/snippets.json`.
- New skill `logicapp-workflow-generator` (`proposed`): builds a complete Logic App project from an approved LLD captured as a spec JSON (`spec/workflow-spec.schema.json`, examples in `spec/examples/`). Rules GEN-01/GEN-02 (no invented shapes, no generation before Gate 3).
- New skill `logicapp-skill-learning` (`proposed`): turns a designer export into catalog proposals. Rules LRN-01/LRN-02 (no catalog edits in project repos, no `verifiedInRepo` without an export).
- New tools: `tools/New-LogicAppFromSpec.ps1` (spec -> `generated/<project>/` with workflows, connections.json, host.json, 5 settings files, GENERATION-REPORT.md), `tools/Get-LogicAppSkill.ps1` (section-filtered skill/catalog lookup), `tools/Add-SkillKnowledge.ps1` (designer export -> proposal in `governance/proposals/`).
- Tooling rewritten for JSON-only: `Test-SkillsLint.ps1` (SKILL.md present = error; 40 KB budget; description/related/loadFirst checks; generator spec assets), `Test-SkillsSecurity.ps1` (mandatory-rule anchors checked by rule id + level inside `skill.json`; GEN/LRN anchors pre-declared), `New-SkillsCatalogIndex.ps1` (emits `description` + `sections`, no `skillMd`).
- Schema `skill.schema.json`: `source` removed, `description` and `notes` added, phases `generate` and `learn` added.
- Orchestrator Phase 4, new-workflow and project-standards skill map now point to the generator; Copilot instructions template points to `skill.json` and the lookup tool.

## 1.3.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`). Can be released together with 1.2.0. Regenerate `logicapp-catalog/index.json` and `skills-manifest.json`; publish the treeHash in the release note.
- New skill `logicapp-catalog` (status `proposed`): machine-readable JSON knowledge base - 13 catalog files (triggers, actions, actions-advanced, connectors, settings, conditions, loops, expressions, expression-functions, patterns, standards, configuration, findings; ~390 entries), `index.json`, JSON Schemas (`schema/catalog.schema.json`, `schema/skill.schema.json`).
- Every skill folder gets `skill.json` (same content as the SKILL.md as rules/procedure/decision tables/templates/examples/checklist with ids), linked from a pointer line under each SKILL.md title; `source.sha256` ties it to the SKILL.md.
- Catalog entries mirror the designer tabs (About, Parameters, Settings, Code view) with standards, required configuration, outputs, pitfalls and verification evidence (tiers aligned with `verified-registry.json`; designer screenshot evidence for the Cosmos DB Query items action: In-app, PREVIEW, retry None).
- SKILL.md clarifications so text and JSON agree: Profile B notes in requirements, HLD, LLD, mapping, orchestrator, quality gates (Blocked by execution policy), connector/expressions/error-handling (httpStatusCodes UNVERIFIED), settings (Basic-auth tokens are secrets), transforms, security (SQL injection = High, Blob RBAC), code review, testing, documentation, CI/CD (API connections, functions build), monitoring, troubleshooting (Liquid JSON, missing connections), migration, governance (skill.json in the quality bar), grounding.
- Tooling: `tools/New-SkillsCatalogIndex.ps1` (regenerates `index.json`); `tools/Test-SkillsLint.ps1` now checks every skill has a parseable `skill.json` with matching name/status and SKILL.md hash, catalog JSON parses, ids are unique and references resolve.
- Central-repo PoC (`governance/ASSESSMENT-AND-ROADMAP.md`), no skill content changed: `skills-manifest.json` regenerated (it still described 1.0.0, so integrity and central CI failed; tree now `8ecf3e6ab99d1b822f921a2fcc44ce9615935335bdded5e1bd5a84ee35b591c1`); new validator regression suite `tools/Test-ValidatorFixtures.ps1` + `tests/validator/cases/` (7 cases), required in both central CI definitions; lint enforces Copilot Agent Skills limits (name max 64 chars `[a-z0-9-]`, description max 1024); first SP filed: `governance/proposals/SP-20261013-validator-unknown-operation-error.md`.

## 1.2.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`). Evidence: `StarterKitLogicAppAutomationLayer/logicapp` (14 workflows), `functions/`, `apim/`. Regenerate `skills-manifest.json` and publish the treeHash in the release note.
- New skills (status `proposed`): `logicapp-http-api-workflows`, `logicapp-watermark-paging-sync`, `logicapp-ado-connector`.
- Project standards: two application profiles (A Mars EDI, B StarterKit) with differences in scopes, catch, naming, connectors, settings; skill map extended.
- Registry: promoted to `verifiedInRepo` - action types ApiConnection, Foreach, InvokeFunction, ParseJson, Response, Until, Wait, Workflow, IncrementVariable, AppendToArrayVariable; trigger types Request, Recurrence; Liquid `JsonToJson`; SQL (executeQuery, insertRow, updateRows, executeStoredProcedure), Cosmos (QueryDocuments, CreateOrUpdateDocument) and Blob (uploadBlob, readBlob, deleteBlob) operations; new `managedApiConnections` and `runtimeConfiguration` evidence sections.
- Corrections: custom-code functions use `[Function("...")]` (not `[FunctionName]`), no ILogger injection, `functions/` layout; Liquid filter naming is C#-style (PascalCase) in the working map.
- Amended: conditions (child status, null literal, delimiter set test, action status, paging stop test), loops (Sequential, `take` caps, per-item isolation, zip), error handling (HTTP profile, Catch must listen for FAILED, orchestrator 502, retry table), triggers (HTTP shapes, Recurrence name/cadence check), builtin/connector actions (Workflow, Wait, SQL, Cosmos, Blob, ApiConnection), expressions, decomposition, complex patterns P14-P18, settings/connections (what the StarterKit repo actually contains and what is missing), new-workflow Profile B templates, Liquid patterns.
- Validator: accepts `Scope-Try`/`Scope-Catch` and Response-based Catch for HTTP workflows, checks Recurrence name vs cadence, child `Workflow` existence, managed connection definition, literal container/database/table names, Response presence; auto-detects the `logicapp` root; folder-name rule accepts `wf-<domain>-<verb>-<entity>`.

## 1.1.0
Status: proposed - pending Skill Owner review (see `governance/AUDIT-LOG.md`). Release note must include the treeHash from `skills-manifest.json`.
- Safety: removed every execution-policy override from tooling and pipelines; scripts run under the existing policy.
- `Sync-Skills.ps1` no longer executes any script from the downloaded source; verifies in-process, optional `-ExpectedTreeHash` (published per release) and `-RequireSignedTag`; enforces `vX.Y.Z` refs; lock records `signedTagVerified`.
- Project `skills-integrity` check: sync-script drift is now a hard failure; Copilot instructions must still reference the governance, grounding and quality-gate skills.
- New `tools/Test-SkillsSecurity.ps1` (+ `-SelfTest` fixtures): prompt-injection phrases, unsafe commands, extended secret patterns, removal of mandatory rule anchors. Required in central CI.
- New skill `logicapp-quality-gates` (status `proposed`): 11 gates, Passed / Failed / Blocked / Not Applicable with evidence.
- Orchestrator: repo inspection step, capability map (COVERED/PARTIAL/GAP), implementation plan before changes, quality-gate line in the final report.
- Governance skill: lifecycle, `CONFLICT` proposals (approved version preserved), untrusted-input rule, ownership file, validation examples in quality bar.
- New `skills-ownership.json` (owner + status per skill, enforced by lint); lint also checks CHANGELOG has the current VERSION.
- New `governance/AUDIT-LOG.md`, `governance/RELEASE-AND-ROLLBACK.md` (signed tags, rollback by patch release, incident handling, monitoring).
- GitHub support: `governance/github/skills-central-ci.yml`, `governance/consumer/github-skills-integrity.yml`, Copilot custom agent template `governance/consumer/logicapp-engineer.agent.template.md` (platform keys UNVERIFIED).

## 1.0.0
- Initial governed release: 40 skills (lifecycle, build, transforms, security, CI/CD, operations, grounding, governance).
- Evidence registry (`logicapp-grounding/verified-registry.json`) enforced by `logicapp-validate`.
- Integrity manifest, sync and lint tooling.
- E5 harness (B-506, B-503, B-504, B-505): `tools/Set-GateApproval.ps1` records each gate sign-off (approver, date, LLD sha256, artifacts) in `approvals.json` `gates[]` (`approvals.schema.json`; `Approve-AssumedDefaults.ps1` now preserves `gates`). Hook scripts in `tools/hooks/`: `Block-SkillEdits.ps1` (PreToolUse, denies edits under `skills-logicapp/**` except `governance/proposals/`; `LOGICAPP_SKILLS_EDIT=1` bypass), `Invoke-ValidateOnWrite.ps1` (PostToolUse, runs `validate-logicapp.ps1`, errors fed back), `Test-BuildOutputs.ps1` (Stop, requires BUILD-REPORT.md and a traceability matrix); wiring in `tools/hooks/settings.example.json` (not enabled in this repo).
- Generator (B-401, B-402): `New-LogicAppFromSpec.ps1` now builds `liquid` (type Liquid, kind JsonToJson, map LogicApp) and `xslt` steps from `inputs.content` + `inputs.mapName` instead of the default TODO branch (shapes verified in I002659A/Teta; other Liquid kinds flagged UNVERIFIED). The `http` step gains `auth` (Basic, ManagedServiceIdentity audience, oauthToken Bearer header), `headers`, `retryPolicy`, `secureData` and `inputs.uriExpression`. New example `logicapp-workflow-generator/spec/examples/transform-and-call.spec.json` (lint-checked).
- Validator (B-406..B-409, B-411): \alidate-logicapp.ps1\ now fails on runAfter cycles, on expressions that do not parse (unbalanced quotes/parens, unterminated \@{\, unknown function name - vocabulary in new \erified-registry.json\ \expressionFunctions.coreWdl\) and, with \-Spec <workflow-spec.json>\, on LLD steps with no action (steps may be marked \outOfScope\). Cross-file checks (appsetting in all 5 env files, declared connections, map files) already existed and now have a dedicated fixture. Fixtures 08-11 added (\Test-ValidatorFixtures.ps1\ supports \specFile\); no new findings on the generated Lucernex and Teta projects.
- B-412: \	ools/Add-AssetKnowledge.ps1\ no longer overwrites a same-day proposal for the same solution: new entries are merged into the \.json\ (existing ids kept) and appended to the \.md\ as an addendum, preserving reviewer edits; a re-run with nothing new is a no-op. B-413: \logicapp-transform-liquid\ rule LIQ-13 - DotLiquid \Replace\ takes a regex, escape metacharacters.
- B-410: new \	ools/Test-LiteralProvenance.ps1\ (grounding rule GRD-12): every workflow folder, app-setting, map, connection and non-secret setting value of a generated project must trace to the LLD, an answered/assumed question, a skill/catalog entry or the spec; others are reported INVENTED (\-Strict\ exits 1; action names are advisory). Lucernex build: 0 strict INVENTED when the spec is supplied.
- Evaluation harness (E6: B-601, B-602 partial, B-603, B-604, B-606, B-607): \harness/\ (README, golden corpus I002659A and I003797 created by \	ools/New-GoldenCase.ps1\, \aseline.json\), \	ools/Compare-WorkflowStructure.ps1\ (structural % match), \	ools/Invoke-ReadinessMutations.ps1\ (question recall / false-question rate; Lucernex 100% / 0%), \	ools/Invoke-SkillsEval.ps1\ (per-case metrics, baseline comparison, exit 1 on regression) and both \skills-central-ci.yml\ files run it. Corpus cases are \aseline-unreviewed\ until a person reviews them. Not measured: LLD-text extraction, workflow unit tests (B-605).
- E3 (B-301, B-302, B-303, B-304): artifact decision table \LBO-DT-artifact\ in the orchestrator; \Get-CapabilityMap.ps1\ now writes an 'Artifact decision table' (Azure target + reason per artifact, overridable with \rtifact.placementReason\) and a per-step 'Step placement' table to CAPABILITY-MAP.md and capability-map.json. New artifact types and capabilities \unction-app\, \infra-bicep\, \shared-workflow\ (solution-spec schema, capabilities.json with requiredFacts) and three new \proposed\ skills: \logicapp-function-app\ (isolated .NET Function App, MI auth, call step, test scaffold), \logicapp-infra-bicep\ (Service Bus entities, Key Vault secret names only, RBAC; API versions and role ids flagged UNVERIFIED), \logicapp-shared-workflow\ (child workflow contract, asset registration). All three are manual builders (no entrypoint tool) and report UNVERIFIED where the repo has no evidence. B-305 (sql-script builder) not started.
- B-507: \	ools/Invoke-LldBuild.ps1\ headless runner: runs the \lld-integration-builder\ agent with the same hooks (generated settings with absolute paths) for CI/batch, takes pre-supplied answers (\preanswers.json\, answered by a named person, never the agent) and an optional Gate A pre-approval, ends with BLOCKED.md instead of guessing, then verifies BUILD-REPORT.md, TRACEABILITY.md, the Gate A LLD hash and optionally the validator (exit 0/3/4/5). The \claude\ CLI flags (\-p --agent --settings --permission-mode --output-format --max-turns\) are UNVERIFIED: the CLI could not be run where this was written; use \-DryRun\ and compare with \claude --help\. \Test-BuildOutputs.ps1\ skips a solution that has BLOCKED.md.
- B-305: new \proposed\ skill \logicapp-sql-script\ (provides \rtifact:sql-script\): idempotent create-mode T-SQL from the LLD DB section, no execution, no credentials. The capability map now shows \rtifact:sql-script\ PARTIAL (was GAP); it becomes COVERED when an owner approves the skill.
- First real-LLD gate run (Teta I003797): readiness input extracted from the LLD -> `Test-LldReadiness.ps1` exit 3 with 4 open BLOCKERs (request path placeholder, APIM operations, Solace base URL, conflicting Solace topics). Fixes found by that run: open questions now keep their id between runs (ids used to be renumbered), and an `answered` row without answer + answeredBy, or an `assumed` row without approvalId, is kept open with a WARN instead of passing the gate. Teta readiness input added to the golden case.

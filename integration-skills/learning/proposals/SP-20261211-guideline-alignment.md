# Skill Change Proposal SP-20261211-guideline-alignment

| Field | Value |
|---|---|
| Type | AMEND + VALIDATOR + CONFLICT (decisions section 7) |
| Status | READY-FOR-REVIEW (changes in sections 3-5); DECISIONS NEEDED (section 7) |
| Raised by (agent/person) | Claude Code, at the repo owner's request (2026-12-11) |
| Project / task context | Review of the skills against 20 company Logic Apps guideline documents: `docs/security/GUIDELINE-COMPLIANCE-REVIEW-2026-12-11.md` (findings H-2, H-3, H-4, M-1, M-6..M-9, L-1, L-2, L-4..L-7) |
| Skills version in use | 4.1.1 |
| Affected skills / files | design-decomposition, logicapps-shared-workflow, logicapps-settings-connections, logicapps-triggers, logicapps-validate (+ validator script), standards-logging, logicapps-actions-connector, quality-security-review, logicapps-http-api, orchestration-lld-build, standards-project, logicapps-workflow-generator (+ generator script, spec schema), logicapps-catalog (catalog + index); descriptions of 18 skills; instructions/logicapps-{workflow,settings}.instructions.md |
| Affected projects / workflows | Generated Profile A workflows (logger `message` at Delivered/Error); any project whose Service Bus/Recurrence trigger has no concurrency or whose settings files hold platform keys (new validator errors) |
| Required approver | skill owners (skills-ownership.json) |
| Proposed version bump | minor - 4.2.0 |

## 1. Problem / gap

The company guideline documents (digest: section 4 of the review, items G-01..G-19) and the skills disagreed or the skills were silent:

| Finding | Guideline | Skills before |
|---|---|---|
| H-4 | G-07 Non-Blocking Child Workflow Calls: a synchronous parent whose child logs MUST call it over HTTP (app-setting URL, `##replace-signature##`, pipeline injects the signature; the child answers early). | design-decomposition, logicapps-shared-workflow and the catalog prescribed the Workflow action only. |
| M-6 | G-02: Service Bus and Recurrence triggers must set `concurrency.runs` 1-30 or the central pipeline fails. | Checklist item only (VAL-CL-9); the validator did not check it. |
| M-7 | G-08 Guardrails: platform runtime settings are never deployed via JSON or CI/CD. | CFG-12 covered `WEBSITE_*` only; not enforced. |
| M-8 | G-10/G-11: store the payload once; blob index tag values <= 256 characters. | LOG-06 and the generator sent the payload at all three log points; no length cap. |
| M-9 | G-12 SharePoint Integration Standard. | Not in any skill. |
| L-1, L-2 | G-01 workflow count guidance; G-15 `-v2` versioning. | Missing. |
| G-13/G-14 | Naming conventions for resources, secrets, containers. | Examples only. |
| H-2, H-3, M-1 | (staged instruction edits) | The new instruction text told the AI to write guard-railed platform settings and inverted the dead-letter rule. |
| Activation | - | 11 of 26 `logicapps-*` skills under the offline activation threshold. |

## 2. Evidence (synthetic values only)

- Company guideline documents (Confluence exports, 2022-12 to 2026-11), read through a masked copy; titles and dates in the review's section 4. The raw extraction set is not in git (`.gitignore`).
- Shapes: Http action and `runtimeConfiguration.concurrency` are verifiedInRepo (catalog `action.http`, `trigger.*`). The new catalog entry `action.http.childWorkflow` is `skillGuidance` (a pattern over the verified Http action).
- What was NOT verified: no PowerShell runtime was used (repo rule: `.ps1` files are not run locally). The validator and generator edits were checked with the PowerShell parser API only (0 parse errors). The validator fixtures, `Test-SkillsLint.ps1`, `Invoke-SkillsEval.ps1` and the generator must run in CI before merge.

## 3. Proposed change (applied in the working tree, uncommitted)

- **design-decomposition**: DEC-11 (call style decision), DEC-CL-7; description/summary; catalogRefs `action.http.childWorkflow`.
- **logicapps-shared-workflow**: SW-07; SW-CL-5 conditional; description/summary/inputs.
- **logicapps-settings-connections**: CFG-12 reworded; CFG-13 `mustNot` (G-08 list + any `AzureFunctionsJobHost__logging__*`); CFG-14 (child URL setting with `##replace-signature##`); CFG-CL-5; non-prod vault name in notes replaced by a placeholder (L-6).
- **logicapps-triggers**: TRG-16 (pipeline gate 1-30, `maximumWaitingRuns` >= 1, matrix as reference); TRG-03/TRG-10 reworded; TRG-CL-7.
- **logicapps-validate**: decision tables and VAL-CL-9; validator script: ERROR for missing/out-of-range trigger concurrency and `maximumWaitingRuns` < 1, ERROR for platform keys in the five settings files, WARN for other `WEBSITE_*` keys, Recurrence runs other than 1, and more than 15 workflows.
- **standards-logging**: LOG-06 (payload once at Received; Delivered/Error `message` null unless a distinct version is kept), LOG-07/LOG-08 (256-character cap), LOG-13 (blob tag limits), LOG-CL-3, LOG-DT-points.
- **logicapps-workflow-generator**: generator sends `message` null at Delivered (or spec `logging.deliveredMessageExpression`) and Error; error message tag cut with `take(..., 256)`; spec schema property `deliveredMessageExpression`.
- **logicapps-actions-connector**: CON-15 (SharePoint via Graph + managed identity + `Sites.Selected`, connector only with an exception DEC), CON-CL-6.
- **quality-security-review**: SEC-04 (SharePoint without exception), SEC-05 (platform settings deployed), SEC-CL-4.
- **logicapps-http-api**: HTTP-11 (`-vN` versioning), HTTP-CL-6.
- **orchestration-lld-build**: LBO-14 (10-15 workflows per Logic App, exception DEC above 15).
- **standards-project**: STD-22 (resource, secret, container, topic naming when the LLD gives none; queue suffix left to CFG-02, see D-4).
- **Catalog**: new `action.http.childWorkflow`; `action.workflow`, `pattern.decomposition.childWorkflow`, `pattern.logging.commonLogger`, `endpoint.commonLogger`, `config.localSettings`, `config.settingsFiles.profileA` and the custom-code `appSettings` note updated; `index.json` regenerated.
- **Descriptions** (activation): actions-builtin, workflow-new, validate, troubleshooting, workflow-generator, expressions, settings-connections, shared-workflow, conditions, triggers, http-api, sync-proxy, transforms, catalog, transform-custom-code, transform-csv-flatfile, transform-liquid, design-decomposition - scope vocabulary only, no prompt text copied.
- **Instructions**: `logicapps-workflow.instructions.md` and `logicapps-settings.instructions.md` rewritten to cite rule ids instead of restating rules (L-5).

## 4. Impact and compatibility

- New validator ERRORs: projects without trigger concurrency on Service Bus/Recurrence triggers, or with platform keys in settings files. Both already fail the central pipeline or break the Guardrails standard, so this moves the failure earlier.
- Generated workflows: Delivered and Error logger calls now send `message: null`. The golden expectations (I002659A, I003797) still carry the payload at all three points: re-run `tools/eval/Invoke-SkillsEval.ps1`, review the structural diff and update the baseline.
- Child workflows: existing Workflow-action callers are not changed; new designs choose per DEC-11.
- Activation baseline `evals/baseline-activation.json` updated: `logicapps-*` 26/26 at threshold (was 11/26), all skills 43/59 (was 26/59), no description clashes. Small dips under the regression threshold: design-intake pick 0.5 -> 0.417, standards-project 0.75 -> 0.667, governance-skills and quality-performance-limits false pick 0 -> 0.1.

## 5. Tests / validation examples

- Offline (run): `python tools/governance/convert_skill_md.py skills --check` OK; `python tools/eval/skill_evals.py check` and `selftest`; activation as above; catalog/rule reference checks.
- CI (not run locally): `tools/eval/Test-ValidatorFixtures.ps1` with the new cases `tests/validator/cases/12-fail-trigger-concurrency-gate` and `13-fail-platform-settings-guardrail` (existing Recurrence fixtures pin that valid concurrency adds no error); `tools/governance/Test-SkillsLint.ps1`; `tools/build/New-SkillsManifest.ps1 -Check`; `tools/eval/Invoke-SkillsEval.ps1`.

## 6. Risk / security

- No mandatory rule is weakened. CFG-13 and SEC-05 tighten configuration; the child-call pattern adds `secureData` on inputs so the signed URL stays out of run history.
- Examples use placeholders only (`<interfaceId>`, `<child URL setting>`); no hosts, names or keys from the source documents.

## 7. Decisions needed (CONFLICT - the approved rule stays in force until owners decide)

| # | Topic | Approved rule now | Company guideline | Options |
|---|---|---|---|---|
| D-1 | Recoverable errors (review M-2) | ERR-05 / COND-16 (decision 2026-12-01): dead-letter 401, 429, 500, 502, 503, 504; Complete everything else, including 403 and failures with no statusCode. | DLQ Handling (2025-10-13): also dead-letter 403 and internal connectivity failures (Cosmos, Key Vault, Storage); confirm 404, 422 and transformation failures with the downstream system. | (a) Align ERR-05 with the guideline: add 403 and status-less connectivity failures (action type ServiceProvider/Http without a response). (b) Keep ERR-05 and ask the guideline owner to update DLQ Handling. Risk of keeping it: a transient Key Vault/Storage/Cosmos outage without a statusCode is Completed and the message is lost. |
| D-2 | MaxDeliveryCount (M-3) | ERR-04: 2. | Retry Strategy (2026-07-13): transport redelivery, default 10; SB trigger matrix: 3-15 (3-5 for bad data). | (a) 10 default, 3-5 for bad-data-prone queues. (b) Keep 2 and document why. |
| D-3 | Stateful vs stateless (M-4) | STD-15 / GEN-11: stateful unless the user asks (run history to trace dead letters). | Stateless vs Stateful (2026-06-04) and Telemetry pattern matrix (2026-10-22): decide by payload size, duration, pattern and criticality; reprocess via Service Bus, not run history. The two guideline documents also disagree (review S-2). | (a) Put the pattern x criticality matrix into STD-15 and have the generator report its choice. (b) Keep stateful default. |
| D-4 | Queue environment suffix (M-5) | CFG-02 and catalog: suffix in every environment (-dev/-qa/-stage/-prod/-dr). | Naming Conventions (2026-03-04): `sbq-<asset>-<purpose>-{dev|qa}`, no suffix in Stage/Prod. The golden expectations disagree with both (I002659A: none; I003797: Prod only). | (a) Follow the guideline and fix catalog + goldens. (b) Keep LLD names verbatim (STD-19) and record the deviation per LLD. |
| D-5 | Retry vs explicit DLQ (S-1) | ERR-04: explicit Complete/Dead-letter in Catch. | Retry Strategy (2026-07) describes lock expiry and redelivery "in catch scope, no requeueing"; DLQ Handling (2025-10) describes explicit settlement. | Ask the guideline owners which document wins; the skills follow DLQ Handling until then. |
| D-6 | Sampling ownership (S-3) | CFG-13 (new): sampling and log level are platform-owned, never deployed. | Guardrails lists sampling keys as never-deploy; the Sampling Catalog speaks of application-specific overrides. | Confirm that overrides go through a Platform Team request only. |

Record each answer as a DEC entry (governance-decision-log) and apply it in a follow-up patch release.

# Guideline compliance and confidentiality review (2026-12-11)

> Folder names are those of the day of this review. Since 2026-12-25 `vscode-extension/` is called `logicapps-extension/`, and `integration-skills/` is called `logicapps-skills/`.

**Scope:** the 20 company guideline documents (extracted to JSON and page images), the staged instruction-file edits derived from them, the 57 skills in `integration-skills/skills`, the skills validator, the golden eval inputs, and the new privacy layer in `vscode-extension/src/security`.
**Builds on:** [SECURITY-AUDIT-2026-11-30.md](SECURITY-AUDIT-2026-11-30.md). Code it already covered was not re-audited.
**Classification of this report:** Internal. It contains no credential, personal name, e-mail address, host name or resource name. Findings cite file paths, image file names and counts only.

---

## 1. Summary

| ID | Severity | Finding | Status |
|---|---|---|---|
| C-1 | **Critical** | An APIM subscription key (test instance) appears in clear text in 4 staged page images. Secret scanners that read text do not see it. | Staged, not committed |
| H-1 | High | The staged extraction set is not sanitised. It holds author names, production resource names, internal hosts, the tenant domain and employee e-mails. | Staged, not committed |
| H-2 | High | The staged settings instruction tells the AI to write platform default settings that the Guardrails standard says must **never** be deployed. Deploying them caused an incident in which workflows were deleted. | Staged |
| H-3 | High | The staged workflow instruction **inverts** the dead-letter rule, contradicting both the DLQ standard and the repo's own skills. | Staged |
| H-4 | High | Skills prescribe the built-in *Workflow* action for child calls. The standard mandates an HTTP call with an app-setting URL and deploy-time signature replacement in the common case. | Committed skills |
| M-1 | Medium | Seven further statements in the staged instructions do not match their source. | Staged |
| M-2 | Medium | Recoverable-error classification (ERR-05) differs from the DLQ standard for 403 and for connectivity failures that carry no status code. | Needs decision |
| M-3 | Medium | MaxDeliveryCount 2 (ERR-04) is below every value in the standard (default 10, matrix 3–15). | Needs decision |
| M-4 | Medium | "Always stateful" (STD-15) versus the standard's stateless/stateful decision matrices. | Needs decision |
| M-5 | Medium | Queue environment suffix: the catalog and both golden eval sets disagree with the naming standard. The central pipeline validates Prod/DR names. | Needs decision |
| M-6 | Medium | The local validator does not enforce the central pipeline's trigger-concurrency gate (1–30, required on Service Bus and Recurrence). | Gap |
| M-7 | Medium | The guardrail settings list is not enforced. CFG-12 covers only `WEBSITE_*`. | Gap |
| M-8 | Medium | The logger sends the payload at all three log points. The standard says to store it once and then reference it. The blob-tag 256-character limit is not stated. | Conflict |
| M-9 | Medium | The SharePoint Integration Standard is not in any skill. | Gap |
| M-10 | Medium | The privacy layer misses 4 kinds of value found in these real documents. | Gap |
| M-11 | Medium | Personal data and internal addresses are already in git history (golden LLD input, P2F reference LLD). | Pushed |
| L-1 … L-7 | Low | Workflow count, versioning, shared APIs, manifest drift, duplicated rules, internal identifiers in skills, `.gitignore` drift. | Gaps |
| S-1 … S-6 | Info | The source guidelines contradict each other or contain unsafe examples. They need architect attention. | Source docs |

**Do first, before any commit:** C-1, then H-1 to H-3 (see section 6).

---

## 2. Method (minimum-information approach)

1. **Pre-screen before reading.** A pattern scan (e-mail, GUID, IPv4, Azure and corporate hosts, ARM IDs, SAS, function keys, connection-string keys, JWT, assigned secrets, name headers, phones) ran over the 3 extraction files and every tracked text file. It printed only categories, counts and value hashes (`len#sha256-6`), never values.
2. **Masked working copy.** The baseline was read only from a copy of `sanitized_extracted_guidelines.txt` in the session scratchpad. That copy had URLs, hosts, GUIDs and e-mails masked and author lines removed. The raw JSON files were never read directly.
3. **Images.** All 40 page images were inspected. Images cannot be masked before viewing, so they were viewed in order to find exposures. Nothing from them is reproduced here.
4. **Comparison.** Each baseline requirement was checked against the skills with targeted searches by topic, not by loading whole skill sets.
5. **Privacy layer.** `protect.ts` was bundled locally and run on the real extraction files and on fabricated control strings. Only survivor counts were printed.
6. **Not done.** There was no line-by-line review of all 57 skills, no re-audit of code covered on 2026-11-30, and no run of repo `.ps1` scripts (project policy). Microsoft platform defaults were not verified online.

The reviewing AI necessarily processed the content it inspected. No content was sent to any other service.

---

## 3. Inventory and classification

| Group | Files | Class | Why |
|---|---|---|---|
| `pdf_inspections/images/Lookup_APIs_*_page_3..6.png` | 4 | **Restricted** | Clear-text APIM subscription key |
| `pdf_inspections/images/*.png` (others, except below) | 33 | Confidential | Employee names (page-1 headers), employee e-mails (Guardrails p4), internal hosts and ports, tenant domain, Key Vault URI, storage/Cosmos/Integration Account names, partner identifiers, pipeline runner paths |
| `Connectors_-_Overview_page_2..4.png` | 3 | Public | Microsoft documentation excerpt |
| `extracted_pdf_guidelines.json`, `pdf_inspections/all_extracted_guidelines.json` | 2 | Confidential | 10 distinct author names (16 occurrences), 25 production Logic App names, non-prod resource names, a storage host, a team name. The two files duplicate each other. |
| `pdf_inspections/sanitized_extracted_guidelines.txt` | 1 | Confidential | Sanitisation incomplete: the storage host, the 25 production names and a team name (in a table) survive |
| `integration-skills/instructions/logicapps-{settings,workflow}.instructions.md` (staged) | 2 | Internal | Accuracy issues (H-2, H-3, M-1) |
| `integration-skills/evals/golden/I002659A/input/lld.md` | 1 | Confidential | 3 employee e-mails, 5 private and 1 public IPv4, a GUID (committed 2026-11-26, on `origin/main`) |
| `company-inputs/reference-builds/_template/P2F/lld/*.md` | 1 | Confidential | Public IPv4, database hosts (committed 2026-12-01, on `origin/main`). The SF LLD is the only one redacted (`_REDACTED`). |
| `integration-skills/skills/**` | 57 skills | Internal | A few real internal identifiers in reference notes (L-6) |
| `vscode-extension/src/**` | – | Internal | Privacy layer reviewed empirically (M-10) |

---

## 4. Baseline digest (sanitised)

These are the requirements extracted from the 20 documents, each with its source and skills coverage. This digest, not the raw extraction set, is the safe artefact to keep in the repo.

| G | Requirement | Source (last updated) | Skills |
|---|---|---|---|
| G-01 | 10–15 workflows per Logic App is a guideline, **not a hard limit** (up to ~1,000 supported). Exceptions are documented per Logic App with justification, expected count and mitigation. | Workflow Count Guidelines p1–2 (2026-05-20) | Gap (L-1) |
| G-02 | Service Bus and Recurrence triggers **must** set `runtimeConfiguration.concurrency.runs` to an integer 1–30, or the central pipeline fails. Maximum waiting runs ≥ 1. Recurrence: runs 1 is recommended. Per-asset exception list. Workflow names are validated too. | same, p3–7 (images) | Partial (M-6) |
| G-03 | Service Bus trigger matrix (API, DB, Events, CPU, Unstable, Bad data: parallelism, batch, max delivery). It is a **reference, "do not follow as-is"**. Batch × processing time < lock duration. Design for idempotency. | SB Trigger Settings (2026-06-02) | Partial |
| G-04 | Disposition: 2xx and 400 → **Complete**. 401, 403, 429, 500, 502, 503, 504 and internal connectivity failures (Cosmos/Key Vault/Storage) → **Dead-letter**. 404, 422 and transformation failures are special cases to confirm with the downstream system. Catch is Filter → Format → Condition → Dead-letter or Complete. | DLQ Handling p1–4 (2025-10-13) | Diverges (M-2) |
| G-05 | Default exponential retry (4). Retry settings configurable per environment, partner and SLA. No retry on business-rule validation. Transport redelivery via peek-lock and MaxDeliveryCount (default 10). Monitor DLQ and alert. | Retry Strategy (2026-07-13) | Partial (M-3) |
| G-06 | Stateless when < 64 KB, < 5 min and simple. Stateful when > 64 KB, > 5 min, orchestration or history replay. Reprocess via Service Bus resubmission, not run history. Pattern × criticality matrix (e.g. Service Bus critical → Stateful; HTTP → Stateless preferred; SFTP, DB polling, batch → Stateful). | Stateless vs Stateful (2026-06-04); Telemetry p4–5 (2026-10-22) | Diverges (M-4) |
| G-07 | Child workflow via an **HTTP action** to a trigger URL held in an app setting with a `##replace-signature##` placeholder, which the pipeline replaces at deploy. Mandatory when the parent is synchronous, the child logs, and logging must not block. The *Workflow* action is only for full end-to-end dependency with guaranteed lightweight logging. | Non-Blocking Child Workflow Calls (2026-01-20) | Conflict (H-4) |
| G-08 | Never deploy these via JSON or CI/CD: `AzureWebJobsStorage`, `WEBSITE_CONTENTAZUREFILECONNECTIONSTRING`, `WEBSITE_CONTENTSHARE`, `WEBSITE_RUN_FROM_PACKAGE`, `FUNCTIONS_EXTENSION_VERSION`, `FUNCTIONS_WORKER_RUNTIME`, `APPINSIGHTS_INSTRUMENTATIONKEY` / `APPLICATIONINSIGHTS_CONNECTION_STRING`, `APP_KIND`, `WEBSITE_VNET_ROUTE_ALL`, `WEBSITE_ENABLE_SYNC_UPDATE_SITE`, `WEBSITE_NODE_DEFAULT_VERSION`, `AzureFunctionsJobHost__logging__logLevel__default`, `AzureFunctionsJobHost__logging__applicationInsights__samplingSettings__{isEnabled, initialSamplingPercentage, minSamplingPercentage, maxSamplingPercentage, excludedTypes}`. | Guardrails (2026-10-14) | Partial (M-7) |
| G-09 | The Platform Team sets log level and sampling at creation. The dev team declares the workload category and requests exceptions before provisioning. Catalog values per environment, including Hypercare and P1/P2 rows. | Sampling Catalog (2026-10-14); Rollout Plan (2026-10-12) | Gap |
| G-10 | Store the payload **once** at workflow start. Later logs carry status and metadata plus BlobUri, CorrelationId and MessageId. Store duplicates only to keep distinct versions (e.g. original and transformed) for audit. | Logger Recommended Approach (2026-11-17) | Conflict (M-8) |
| G-11 | Logger: HTTP POST, with URI and subscription key from app settings. Blob index tags: max 10, key 1–128 characters, value 0–256 characters (longer values fail with `TagsTooLarge`). | AIS Logger Details p3–7 (2025-02-25) | Partial (M-8) |
| G-12 | SharePoint: Microsoft Graph with a system-assigned managed identity, least privilege and `Sites.Selected`. The SharePoint connector only with an approved architecture exception that documents justification, authentication, permission model, ownership and security review. | SharePoint Integration Standard (2026-09-01) | Gap (M-9) |
| G-13 | Naming. Key Vault secret `<asset>-<caller-asset>-<purpose>` (asset ≤ 20, purpose ≤ 30 lowercase). Container `<asset>-<purpose>` ≤ 63. Cosmos DB `<asset>` / `<asset>-<purpose>`. Queue `sbq-<asset>-<purpose>-{dev\|qa}` with **no suffix in Stage/Prod** (topics `sbt-`). Workflow `wf-<purpose>` ≤ 50 recommended. The architect signs off the AssetName. | Naming Conventions (2026-03-04) | Partial (M-5) |
| G-14 | Resources `<type>-<app>-<env>-<region>-<instance>`. Types `logic`, `st`, `sb`, `evhns`, `func`, `apim`, `appi`, `log`, `rg`, `kv`, `ia`. Environments `np`, `test`, `prod`. Regions `eu2` (primary) and `cus` (DR). App segment ≤ 14. Logic App name ≤ 32. Tag `asset_name`. | Project Resource Naming (2026-04-15) | Examples only |
| G-15 | Version only HTTP-triggered workflows. A new workflow per version with suffix `-v2`, `-v3` (v1 has no suffix). | Logic App workflow (2025-07-07) | Gap (L-2) |
| G-16 | Service-provider connections use `@appsetting()` parameters. Managed connections use managed identity in Azure; Raw keys are local-only (7-day). | Connectors (2022-12-06) | Covered (CFG-06) |
| G-17 | Routing and mapping configuration is fetched from Cosmos DB in one query. Maps live in the Integration Account. The Cosmos connection is a Key Vault reference. | Mapping & Routing (2024-11-27) | Not assessed in depth |
| G-18 | Shared Lookup API (APIM key; 404, 200-empty, 401 and 400 semantics) and Smart/Wildcard Routing API (POST; 400, 404, 500). | Lookup APIs LLD (2025-09-02); Smart Routing (2025-08-28) | Gap (L-3) |
| G-19 | Production log-level rollout governance: batches, hypercare, owner approval, baseline and rollback. | Rollout Plan (2026-10-12) | Operations scope |

---

## 5. Findings

### C-1 · Critical · Clear-text APIM subscription key in staged images

- **Where:** `pdf_inspections/images/Lookup_APIs_V1___Low-Level_Design_(LLD)_-_Overview_page_{3,4,5,6}.png`. Each image shows a 32-hex-character `Ocp-Apim-Subscription-Key` header value for the test API gateway. The source Confluence page contains the same screenshots.
- **Why it matters:** IBM Vault Radar and `Block Secrets` scan text, not pixels, so this commit would not be blocked. Anyone with repo or AI-tool access could call the Lookup APIs.
- **Fix:** do not commit the images (section 6, step 1). **Rotate (regenerate) the subscription key**: it is exposed in the source page regardless of this repo. Ask the page owner to replace the screenshots with redacted ones and to change the example to read the key from an app setting (see S-4).

### H-1 · High · Staged extraction set is not sanitised

- **Where:** `extracted_pdf_guidelines.json`, `pdf_inspections/all_extracted_guidelines.json`, `pdf_inspections/sanitized_extracted_guidelines.txt`, and 37 non-public PNGs.
- **Detail:**
  - Both JSON files keep `Last updated by | <name>` for 10 people.
  - All three files keep 25 production Logic App names and several non-prod resource names (Rollout Plan tables), plus a storage-account host (AIS Logger p7). The "sanitized" text redacted the team name in prose but not in the extracted table.
  - The PNGs repeat everything above and add employee e-mails (Azure activity log, Guardrails p4), the tenant `onmicrosoft` domain, internal messaging hosts and ports, partner identifiers, a Key Vault URI and pipeline runner paths.
  - Text sanitisation never applied to the images.
- **Fix:** keep these out of git (section 6, step 1). Commit only the digest in section 4, or a reviewed equivalent.

### H-2 · High · Settings instruction directs deploying guard-railed platform settings

- **Where:** `integration-skills/instructions/logicapps-settings.instructions.md:19-22` (staged). The file applies to `**/*settings*.json`, `host.json` and `connections.json`.
- **Detail:** It says runtime settings "must strictly adhere to platform defaults: `FUNCTIONS_WORKER_RUNTIME: node`, `WEBSITE_NODE_DEFAULT_VERSION: ~18`, `AzureWebJobsStorage: …`". An AI editing a settings file will add these keys. G-08 says they must never be deployed via JSON or CI/CD: a cross-environment storage value caused a Terraform restore that deleted workflows. The `node` value also contradicts the catalog and CODE-04 (`dotnet` for custom code). Lines 24-28 present the sampling catalog as project settings, but it is platform-owned (G-09).
- **Fix:** replace these lines with "Never write the G-08 keys to any settings file; log level and sampling are requested from the Platform Team."

### H-3 · High · Dead-letter rule inverted

- **Where:** `integration-skills/instructions/logicapps-workflow.instructions.md:20` (staged). It applies to every `wf-*/workflow.json`.
- **Detail:** It says to dead-letter "functional/data errors" and let "transient infra failures" be redelivered or abandoned. G-04 says the opposite: data errors are Completed and transient or system errors are dead-lettered. The repo's own rules agree with G-04: ERR-04 and ERR-05 (`skills/logicapps-error-handling/SKILL.md:37-38`), COND-16 (`skills/logicapps-conditions/SKILL.md:48`), TRF-05 and RQA-06. An instruction file that conflicts with the skills puts poison messages in the DLQ and loses transient ones to redelivery limits.
- **Fix:** replace the line with a reference to ERR-04/ERR-05 instead of restating the rule.

### H-4 · High · Child-workflow invocation contradicts the non-blocking standard

- **Where:** `skills/design-decomposition/SKILL.md:3,19` ("calling with the Workflow action"); `skills/logicapps-shared-workflow/SKILL.md:19` ("caller steps replaced by Workflow actions").
- **Detail:** G-07 makes an HTTP call mandatory when the parent is synchronous, the child logs, and logging must not block the parent. Every Profile A workflow logs (LOG-01), so this is the common case. No skill describes the app-setting URL, the `##replace-signature##` placeholder or the pipeline step. The staged workflow instruction (`:22`) states the rule, but the skills say otherwise, so the AI gets two answers.
- **Fix:** add a decision rule (HTTP + signature placeholder versus Workflow action, using the G-07 conditions) to `design-decomposition` and `logicapps-shared-workflow`. Add a catalog shape (`action.http.childWorkflow`) and an app-setting pattern to `logicapps-settings-connections`.

### M-1 · Medium · Other inaccuracies in the staged instructions

| Line | Staged statement | Source says |
|---|---|---|
| workflow `:13` | "Max 15 workflows … to prevent runtime resource/thread exhaustion" | 10–15 is guidance for designer, deploy and manageability reasons. No hard limit. Exceptions are documented (G-01). |
| workflow `:14` | "Default to Stateless …" | Conflicts with STD-15 and GEN-11, and with the newer pattern matrix (G-06). |
| workflow `:15-19` | 4-row concurrency matrix stated as rules | 6 rows; "do not follow as-is"; lock-duration and idempotency rules omitted (G-03). |
| workflow `:21` | "Exponential, Count 4, Interval PT7S, Min PT7S, Max PT2M" | The source gives count 4 (~5 s, 30 s, 2 min) and a configurable example (5, PT10S, PT2M). PT7S is not in the source (G-05). |
| settings `:15` | Key Vault example `Asset101-Salesforce-ApiKey` | The purpose part is lowercase, and the caller-asset segment is optional (G-13). |
| settings `:18` | `la-<project>-<env>-<region>-<instance>`; `sb-`/`kv-` without instance | `logic-…`; every type takes `<instance>`; env is `np`/`test`/`prod` (G-14). |
| settings `:28` | "Production 50 % Critical, 20 % Medium, 10 % Low" | Critical 50 %, Medium 20–30 %, **High-volume 10–20 %, Low-volume 50–100 %** (G-09). |
| settings `:29` | `@appsetting` connection strings **and** `ManagedServiceIdentity` | These are alternative authentication modes for a connection, not both at once. |

**Correct and worth keeping:** environment parity, both Key Vault reference forms, the extension bundle range, the SharePoint bullet (`workflow :24`), and the G-07 and G-10 intent (`:22-23`). The last two must also go into the skills (H-4, M-8) so the AI gets one answer.

### M-2 · Medium · Recoverable-error classification differs from the DLQ standard

`skills/logicapps-error-handling/SKILL.md:38` (ERR-05, "company standard", decision 2026-12-01) dead-letters 401, 429, 500, 502, 503 and 504, and **completes 403 and any failure without a status code**. G-04 dead-letters 403 and internal connectivity failures (Cosmos, Key Vault, Storage), and asks for confirmation on 404, 422 and transformation failures. **Risk:** a transient Key Vault, Storage or Cosmos outage surfaced without `statusCode` is Completed, and the message is lost. **Decision needed:** align ERR-05 with G-04, or update G-04, and record it as a DEC entry.

### M-3 · Medium · MaxDeliveryCount 2

ERR-04 (`:37`) says "MaxDeliveryCount is 2". G-05 relies on transport redelivery (default 10), and the G-03 matrix gives 3–15 (3–5 for bad data). A value of 2 leaves little room for the redelivery strategy the standard describes. **Decision needed.**

### M-4 · Medium · Stateful by default

STD-15 (`skills/standards-project/SKILL.md:45`) and GEN-11 (`skills/logicapps-workflow-generator/SKILL.md:57`) choose stateful unless the user asks otherwise. Their reason is to trace dead-lettered messages via run history. G-06 makes it a decision by size, duration, pattern and criticality, and says to reprocess via Service Bus, not history. **Fix:** put the G-06 matrix into `standards-project` and have the generator report its choice and the reason.

### M-5 · Medium · Queue environment suffix

- The catalog (`skills/logicapps-catalog/assets/catalog/configuration.json:25`) and CFG-02 (`skills/logicapps-settings-connections/SKILL.md:34`) apply an environment suffix in every environment.
- G-13 uses the suffix only in Dev/QA. The central pipeline has "Validate ServiceBus Queue and Topic Names Prod/DR" steps.
- Golden expectations: `evals/golden/I002659A/expected/*settings.json` have no suffix in any environment. `evals/golden/I003797/expected/*settings.json` have the suffix **only in Prod**, the inverse of G-13.
- If the LLDs dictated these names (STD-19), record the deviation. Otherwise fix the catalog and the goldens.

### M-6 · Medium · Trigger concurrency gate not enforced locally

`skills/logicapps-validate/scripts/validate-logicapp.ps1` checks Recurrence `timeZone` and name and interval (`:220-226`), but not concurrency. The concurrency rule exists only as checklist item VAL-CL-9. The generator sets 5 for Service Bus, but hand edits and Recurrence triggers can reach the central pipeline and fail there. **Fix:** add an ERROR when a Service Bus or Recurrence trigger lacks `runtimeConfiguration.concurrency.runs`, or the value is not an integer from 1 to 30. Add a WARN when a Recurrence trigger has runs ≠ 1. Add cases to `tests/validator/cases/`.

### M-7 · Medium · Guardrail settings not enforced

CFG-12 (`skills/logicapps-settings-connections/SKILL.md:44`) says only "WEBSITE_* settings are never written". The validator only skips `WEBSITE_*` when checking references (`validate-logicapp.ps1:367`). **Fix:** extend CFG-12 to the full G-08 list as a `mustNot`, and add a validator ERROR when any G-08 key appears in a per-environment settings file. `local.settings.json` is local-only and stays exempt. Note also that `samples/host.json` excludes `Request` from sampling, while the platform default excludes `Exception`.

### M-8 · Medium · Logger payload duplication; tag limit

- LOG-01 and LOG-06 (`skills/standards-logging/SKILL.md:39,44`) and `pattern.logging.commonLogger` send `base64(payload)` at Received, Delivered **and** Error.
- G-10 says to send the payload once (Received), keep the returned `blobUri`, and send metadata plus BlobUri, CorrelationId and MessageId afterwards. A second copy is justified only for a distinct transformed version.
- G-11: blob index tag values longer than 256 characters fail (`TagsTooLarge`), but LOG-07 and LOG-08 (businessMarker, additionalProperties) set no length cap.
- **Fix:** update LOG-06 and the catalog pattern, add a 256-character cap, and update the reference workflow.

### M-9 · Medium · SharePoint standard missing

No skill mentions SharePoint. **Fix:** add a rule (to `logicapps-actions-connector` or `standards-project`) with the G-12 approved pattern and the exception record. Have `quality-security-review` flag any SharePoint connector use that lacks an exception DEC.

### M-10 · Medium · Privacy-layer gaps (`vscode-extension/src/security`)

Tested in `source` mode, the mode used for documents and guideline pages, with fabricated control strings and the real extraction files:

| Value type | Result |
|---|---|
| Labelled person, e-mail, private IP, Azure storage and vault host, APIM key (label or table) | Redacted ✔ |
| Confluence header `Last updated by \| Surname, Given (Contractor) \| date` | **Not redacted.** 16 real names survive in the JSON. |
| Azure resource names in free text (`logic-…-prod-…-01`) | **Not redacted.** All 25 production names survive. |
| Internal host with a non-HTTP scheme and port (`tcps://host.corp-domain:9443`) | **Not redacted** |
| Tenant domain in a portal URL (`#@<tenant>.onmicrosoft.com`) | **Not redacted** |
| JSON passed as *text*: URL after an escaped `\n` | Host missed (this is fine through `protectJson`) |

`guardText` (guard mode) is deliberately narrow and redacts none of the four gaps above. That is by design, but it means source mode must catch them.

**Fix:**
- Add a "Last updated by / Created by / Owner" pipe-header rule and `Surname, Given` name ordering.
- Add an Azure-naming pattern (`(logic|func|kv|st|sb|ia|apim|appi|log|rg|evhns)-…-(np|test|prod|dev|qa)-…-\d{2}`).
- Detect any `scheme://host:port`.
- Redact `@<tenant>.onmicrosoft.com`.
- Add regression cases to `test/privacy.test.ts`.

**Pictures:** they cannot be redacted. This is documented, and the default is `ask` (`package.json:236`). For confidential projects, recommend an organisation default of `never`.

### M-11 · Medium · Personal data and internal addresses already in history

`integration-skills/evals/golden/I002659A/input/lld.md` (3 employee e-mails, internal IPs, a GUID) and the P2F reference LLD (public IP, database hosts) are on `origin/main`. **Fix:** redact both in a new commit and apply the `_REDACTED` convention to every LLD input. Whether to rewrite history is an owner decision: it is destructive and needs coordination.

### Low

- **L-1** G-01 (workflow count and exception record) is not in `artifact-planner` or `orchestration-lld-build`. Add a WARN at more than 15 workflows per Logic App project.
- **L-2** G-15 versioning (`-v2` suffix, HTTP-triggered only) is missing from `logicapps-http-api` and `standards-project`.
- **L-3** The shared Lookup and Smart/Wildcard Routing APIs (G-18) are not catalogued as reuse candidates in `standards-shared-assets`. When added, require the key as a Key Vault app setting and `secureData` on Smart Routing responses (S-5). Treat the best-match "non-deterministic" warning as an error.
- **L-4** `integration-skills/skills-manifest.json` still holds the HEAD hashes of both instruction files. Committing the staged edits without regenerating it fails the integrity check. VERSION and CHANGELOG still need the bump left open from the previous audit.
- **L-5** The dead-letter rule is restated in 5+ places (ERR-04/05, COND-16, TRF-05, RQA-06, and now the instructions). H-3 shows how restating drifts. Instruction files should cite rule IDs only.
- **L-6** Skill notes carry real internal identifiers: a non-prod vault name (`logicapps-settings-connections/references/notes.md:6`), real project resource names (`standards-project/references/notes.md:10-12`) and a project landscape (`design-intake/references/magento-petc-slsae-landscape.md`). These sync to consumer repos. Replace them with placeholders where they serve only as examples.
- **L-7** The root `.gitignore` ignores `.claude/agents/`, but 5 agent files are tracked.

### Source-document issues (for the architects who own the guidelines)

- **S-1** Retry Strategy (2026-07: failure → lock expiry → redelivery; "in catch scope, no requeueing") contradicts DLQ Handling (2025-10: explicit Complete or Dead-letter in Catch).
- **S-2** Stateless-by-default (2026-06) contradicts the pattern matrix (2026-10: Service Bus critical → Stateful; Recurrence usually Stateful).
- **S-3** Guardrails list the sampling settings as never-deploy, while the Sampling Catalog speaks of "application-specific overrides". State explicitly that overrides go through the Platform Team.
- **S-4** The Lookup API LLD hardcodes a live subscription key in its example HTTP action, which contradicts SEC-01 (see C-1).
- **S-5** Smart/Wildcard Routing responses include `auth.clientId` and `auth.clientSecret` fields. If real secrets flow there, they land in Logic App run history unless callers set `secureData`. Prefer returning a Key Vault secret name.
- **S-6** Workflow naming: the guideline uses `wf-<purpose>` (lowercase examples, ≤ 50 characters), while the project uses `wf-<Source>To<Target>-<Entity>-<Action>`. The pipeline accepts both. Confirm the length rule.

---

## 6. Actions in order

1. **Now, before any commit.**
   - Unstage `extracted_pdf_guidelines.json` and `pdf_inspections/` (`git restore --staged …`).
   - Move them out of the repository and add `pdf_inspections/` and `extracted_pdf_guidelines.json` to `.gitignore`.
   - **Rotate the test APIM subscription key** and notify the Lookup API page owner (C-1, S-4).
2. **Rewrite the two staged instruction files.** Keep the correct items listed under M-1, fix H-2, H-3 and M-1, and cite rule IDs. Regenerate the manifest and bump VERSION and CHANGELOG (L-4).
3. **Architect decisions, recorded as DEC entries:** M-2, M-3, M-4, M-5, S-1, S-2, S-3.
4. **Skill and validator changes:** H-4, M-6, M-7, M-8, M-9, then L-1, L-2, L-3, L-5, L-6, each with eval or validator test cases.
5. **Privacy layer:** the M-10 detectors, with regression tests.
6. **History:** redact M-11 files going forward; the owner decides on a history rewrite.

## 7. What is already strong

- Skills are generated from `rules.json`, with stable rule IDs, profiles, load-first order, checklists, per-skill eval rubrics and catalog references. They are context-efficient (67–127 lines).
- Grounding (GRD-01), Key Vault-only secrets (CFG-04/05), logger isolation (ERR-07, LOG-09), the Try/Catch architecture and the existing DLQ semantics match the standards.
- The privacy layer redacts in layers, keeps the placeholder map in memory only, restores only to the originating action, and makes picture sending opt-in with a clear warning.

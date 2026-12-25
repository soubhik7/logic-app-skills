<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App Project Standards (Mars EDI / AIS + StarterKit) - decision tables

## STD-DT-skillmap - Skill map (need -> skill)

Mandatory project standards for any Azure Logic Apps Standard work in this repo (folder layout, naming, workflow.json skeleton, app-setting rules, what never to hard-code). Read FIRST before creating or editing any workflow, then load the topic skill you need (triggers, loops, conditions, builtin actions, connectors, expressions, error handling, logging, transforms, settings).

| need | skill |
|---|---|
| Create a whole new workflow end-to-end | logicapps-workflow-new (manual) or logicapps-workflow-generator (from spec JSON after Gate 3) |
| Trigger (Service Bus, HTTP, Recurrence, SFTP) | logicapps-triggers |
| HTTP-triggered API / orchestrator / child workflow, APIM-fronted read API | logicapps-http-api |
| Incremental REST-to-SQL sync with Cosmos watermark and paging | logicapps-watermark-paging |
| Azure DevOps work items (visualstudioteamservices), ADO status deck | logicapps-ado-connector |
| Foreach / Until / Select / Filter / concurrency | logicapps-loops |
| If / Switch / expression conditions | logicapps-conditions |
| Compose, variables, Http, Parse JSON, Response, Terminate, Scope, Workflow, Wait | logicapps-actions-builtin |
| Service Bus / SFTP / Blob / SQL / Cosmos ServiceProvider actions, managed ApiConnection | logicapps-actions-connector |
| Workflow expression language & null-safety | logicapps-expressions |
| Try/Catch, runAfter, retry, DLQ vs Complete | logicapps-error-handling |
| Common Azure Logger (APIM) payloads | standards-logging |
| LLD says logs go to Datadog (Common Logger forwards to Datadog) | standards-logging |
| Direct Datadog intake call decided in the Design Brief / other sink | standards-logging-datadog |
| OAuth2 token (Okta, SAP IAS/BTP), token-caching workflow | logicapps-oauth-token-caching |
| Sync request/response API proxy via APIM | logicapps-sync-proxy |
| Service Bus batch trigger (max batch N, concurrency) | logicapps-triggers section 1b |
| Which transform technique? (all format pairs) | logicapps-transforms |
| XSLT 1/2/3 recipes | logicapps-transform-xslt |
| Liquid templates | logicapps-transform-liquid |
| Inline JS, C# script, local .NET function, Azure Function | logicapps-transform-custom-code |
| CSV, delimited, fixed-width flat files | logicapps-transform-csv-flatfile |
| SAP IDoc, EDI X12/EDIFACT, HL7, B2B, binary | logicapps-transform-edi-idoc |
| appsettings per env, Key Vault, connections.json | logicapps-settings-connections |
| Lint/validate before commit | logicapps-validate |
| LLD diagram / notes / docs -> approved design | design-intake |
| Check an LLD states every fact a build needs before Gate A (pattern classification, BLOCKER/MAJOR/MINOR facts, open questions) | design-lld-readiness |
| Parallel, batching, idempotency, saga, routing, claim-check... | design-integration-patterns |
| Split into parent/child or queue-connected workflows | design-decomposition |
| Prove design coverage, scenario matrix, SpecFlow tests | quality-traceability-testing |
| No-hallucination protocol, evidence tiers, registry | governance-grounding |
| Skills are read-only; integrity check; propose skill changes | governance-skills |
| Final quality-gate report | quality-gates |
| Business doc / HLD / LLD -> production, full lifecycle | orchestration-sdlc |
| BRD / story / notes -> REQ/NFR catalogue | design-requirements-analysis |
| Architecture, integration style, ADRs | design-hld-architecture |
| Workflow-level LLD, mermaid flow, action plan | design-lld-authoring |
| Field-level mapping spec, samples | design-mapping-spec |
| Secrets, identity, RBAC, network, PII | quality-security-review |
| Capacity, concurrency, limits, sizing | quality-performance-limits |
| PR/self review checklist | quality-code-review |
| README, runbook, release notes, handover | quality-documentation |
| Release, tokens, queues, promotion, rollback | platform-cicd-deployment |
| Alerts, KQL, DLQ reprocessing, runbook | platform-monitoring-operations |
| Failed run / bug diagnosis | logicapps-troubleshooting |
| Legacy (BizTalk/SSIS/Mule/Consumption) -> Standard | design-migration |
| Exact JSON shape, designer settings/about, expression function, catalog lookup | logicapps-catalog |
| Generate workflow.json from an approved LLD spec file | logicapps-workflow-generator |
| Learn a new connector/action from a designer export (catalog gap) | governance-skill-learning |

## STD-DT-profiles - Profiles A vs B (details: catalog standard.profiles)

| aspect | A | B |
|---|---|---|
| scopes | Try / Catch | Scope-Try / Scope-Catch |
| triggers | Service Bus peek-lock, SFTP | HTTP Request, Recurrence |
| catch ends with | logger + settle + Terminate Failed | Response |
| naming | wf-<Source>to<Target>-<Entity> | wf-<domain>-<verb>-<entity>[-paging] |

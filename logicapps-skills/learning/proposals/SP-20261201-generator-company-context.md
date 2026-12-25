# SP-20261201-generator-company-context

| Field | Value |
|---|---|
| Type | AMEND (generator, logging, connector, triggers, settings, project, orchestrator) |
| Version | 4.1.0 |
| Status | pending owner review |
| Evidence | `company-inputs/reference-builds/_template/P2F` and `.../SF`; `company-inputs/Solace/Publishing Application Header Standards and Governance Policy - Exclusively Framed for S-4 ASAPIO.md` |
| Decided by | user, 2026-12-01 (answers below); defaults accepted for the unanswered items |

## Decisions

| # | Question | Answer |
|---|---|---|
| 1 | Where does the logger context come from? | Chained workflows: Service Bus `userProperties` (businessAppName, techAppName, transactionId, Region, Country, Source, Scope). App settings only for environment, mediaType, segment. |
| 2 | First workflow of a chain (no userProperties)? | As wf-FMtoSB-Publish: prev* / Source / Scope / Destination from the LLD, correlation id built per the LLD, currentBusinessAppName and messageSchema from app settings, transactionId = run id, prevTransactionId empty. |
| 3 | Set_SourceData? | Keep it, as a blank string. |
| 4 | Pass the context on? | Yes, on every Service Bus send and Solace publish. Solace: the header standard's full list (9 mandatory + 3 optional, lowercase). |
| 5 | Workflow names | Default accepted: `wf-<Source>To<Target>-<Entity>-<Action>` (LLD names win). |
| 6 | App setting names | Default accepted: interface-specific settings prefixed with the interface id. |
| 7 | One project per LLD or per Logic App? | Per Logic App resource. |
| 8 | Stateful or stateless? | Left to Claude: stateful (run history to trace dead-lettered messages); stateless only when asked. |
| 9 | Trigger concurrency | Default accepted: 5, 1 when ordering matters. |
| 10 | SFTP settings | Default names `<interfaceId>-Sftp-*`; username and private key in Key Vault. |
| 11 | Maps | Stub files in Artifacts/Maps + TODO. |
| 12 | Session queues and Solace publish in the generator? | Yes. |
| 13 | Skill owner group | Not given - stays `@your-org/skill-owners`. |

## Findings against the Solace header standard (reference build P2F)

- `wf-SBtoSolaceSourcing-Publish#Send_PO_to_Solace` lacks `solace-delivery-mode` and `solace-user-property-x-applicable-business-segment`, uses mixed-case header names, and builds a new correlation id (`FM-PUR-...-BATCH-<utcNow>`) instead of propagating it. The standard makes the publishing team responsible for correcting this.
- 4.0.0 `pattern.solace.restPublish` copied those gaps; corrected in 4.1.0.

## Verification still needed

- `New-LogicAppFromSpec.ps1` was edited without a PowerShell runtime: run `Invoke-SkillsEval.ps1` (or the generator on both golden specs) and the validator before merging.
- `onSingleNewMessageFromQueueSession`: designer label not captured (`labelsVerified: false`).
- `x-publisher-environment` is derived as `toUpper(environment)`; the policy enum is DEV | QA | PRE-PROD | PROD | DR - check that the `environment` setting values map onto it (e.g. Stage -> PRE-PROD).

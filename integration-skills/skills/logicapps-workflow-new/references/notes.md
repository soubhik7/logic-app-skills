<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Create a New Workflow (build orchestrator) - notes

## Complex / design-driven requests (LLD diagram, discussion notes, docs, >1 system, branches, loops, parallel steps)

1. `design-intake` -> Design Brief in `docs/design/<wf>.md`; wait for user approval.

## 1. Scaffold

- Folder `src/LogicApp/wf-<Source>to<Target>-<Entity>/workflow.json` using the skeleton in `standards-project`.

## 4. Try scope content, in this order

5. Validation `If` (data/receiver present?) -> `logicapps-conditions`; `else` = Complete + Logger(Error) + Terminate 400

9. `Calling_Logger_Function_-_Message_Delivered_Success` + `Handle_Logger_Function_Error-...`

## 6. Configuration -> `logicapps-settings-connections`

- `Workflows.<wf-name>.FlowState` = `Disabled` in Dev settings until tested (matches repo practice)

## 7. Docs & tests

- Add SpecFlow feature in `src/Test/Integration/SpecFlowProject.Test/Features/` (happy path + non-recoverable + recoverable). Replace scaffold TODOs, never leave `REPLACE_WITH_*` for the workflow you add.

## Template: queue -> transform -> SFTP (most common)

Copy `wf-SolacetoMarsSFTP-BillingDocument/workflow.json` and replace:

---
applyTo: "**/wf-*/workflow.json,**/LogicApps/**/connections.json,**/LogicApps/**/parameters.json,**/LogicApps/**/host.json"
description: "Logic Apps Standard workflow files"
---

# Logic Apps Standard workflow files

Rules for Logic Apps Standard project files. Use skills `logicapps-triggers`, `logicapps-actions-builtin`, `logicapps-actions-connector`, `logicapps-error-handling`, `logicapps-expressions` and the catalogue (`logicapps-catalog`) for exact shapes. The rule text lives in the skills: this file points at rule ids and never restates or changes them.

- Copy shapes from the catalogue; never invent an operationId, parameter, connector name or expression function (skill `governance-grounding`, GRD-01). Unknown = `<TODO:...>` plus a question.
- Every Scope has a Catch; peek-lock messages are completed or dead-lettered on every path (REL-01). Which failures are dead-lettered and which are completed is ERR-04 and ERR-05 in `logicapps-error-handling` - follow them as written.
- Service Bus and Recurrence triggers set `runtimeConfiguration.concurrency.runs` to a whole number from 1 to 30; the central pipeline rejects anything else (TRG-16). Recurrence uses 1 (TRG-10). The Service Bus trigger matrix in `logicapps-triggers` is a starting point, not fixed values.
- Workflow kind (stateful or stateless) follows STD-15 and GEN-11; Http retry policies follow STD-10.
- A synchronous parent whose child logs calls the child with an Http action to an app-setting URL (`##replace-signature##` placeholder), and the child answers early; the Workflow action only for a full end-to-end dependency (DEC-11, CFG-14).
- Logging: three log points (LOG-01); the payload is sent once, at Message Received (LOG-06); logged tag values stay within 256 characters (LOG-13).
- SharePoint only through Microsoft Graph with the managed identity and `Sites.Selected`, or with an approved exception (CON-15).
- Version only HTTP-triggered workflows, as new `-v2`, `-v3` workflows (HTTP-11). More than 15 workflows in one Logic App needs an exception record (LBO-14).
- Names, queues, URLs and limits come from the LLD or an approved decision in `docs/integrations/<ID>/decisions.md`; cite the DEC id or LLD section in BUILD-REPORT.md.
- No secrets or callback URLs in code: `@appsetting('...')` + Key Vault references (SEC-01).
- After editing, the validate-on-write hook runs `logicapps-validate`; fix every ERROR before the next file.

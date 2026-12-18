<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Decision log (inner-loop decision store) - decision tables

## DLOG-DT-type - Which entry type

| situation | type |
|---|---|
| Choosing between options the LLD leaves open (sessions vs concurrency 1) | design |
| Applying a default because the LLD is silent (retry count, lock duration) | assumption |
| Implementing differently from what the LLD says | deviation |
| A fact is missing and a person must answer (GAP, BLOCKER) | question |
| Gate A (plan approved) / Gate B (build accepted) | gate |

## DLOG-DT-verify - verify expressions (joined with ' && ')

| form | example |
|---|---|
| file:<path> exists \| missing | file:infra/servicebus.bicep exists |
| grep:<path> /<regex>/ | grep:src/LogicApps/app/wf-A/workflow.json /"splitOn"/ |
| nogrep:<path> /<regex>/ | nogrep:src/LogicApps/app/connections.json /AccountKey=/ |
| json:<path> <dotted.path[0]> == <value> | json:src/LogicApps/app/host.json extensionBundle.id == Microsoft.Azure.Functions.ExtensionBundle.Workflows |
| bicep:<kind>[<name>].<property> == <value> | bicep:queue[sbq-teta-payroll].requiresSession == true |
| manual: <what a reviewer checks> | manual: plan reviewed at Gate A |

## DLOG-DT-recon - Reconciliation findings

| finding | means | fix |
|---|---|---|
| decided-not-built | approved verify fails or an affects file is missing | build it, or propose a superseding entry |
| built-not-decided | connection / setting / workflow / retry policy / Bicep name traces to no LLD text, approved decision, answered question or standard | propose an entry (DLOG-01) or remove the element |
| needs-reapproval | approval cites an older LLD sha256 | person re-approves (new entry superseding the old one) |
| stale-proposal | proposed longer than N days | remind the approver |
| invalid-approval | approved-by is not a decisions.md CODEOWNER | a code owner approves |
| supersedes | unknown / circular chain or superseded entry not marked superseded | person fixes the status |

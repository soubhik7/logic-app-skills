<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Azure DevOps connector & status-deck pipeline - decision tables

## ADO-DT-calls - Calls (all verified)

| need | call | entry |
|---|---|---|
| Raw ADO REST (expand relations) | post /httprequest, body {Method: GET, Uri: <project>/_apis/wit/workitems/<id>?$expand=relations&api-version=7.1} | op.visualstudioteamservices.httpRequest |
| Typed work item | get /_apis/wit/v2/workitems/<id> + queries account, project, typeName | op.visualstudioteamservices.getWorkItemDetails |
| Comments | get /_apis/wit/workitems/<id>/comments + queries account, project, order desc, includeDeleted false | op.visualstudioteamservices.getWorkItemComments |

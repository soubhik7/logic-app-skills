---
name: logicapps-ado-connector
description: "How to read Azure DevOps work items from Logic Apps Standard with the managed \"visualstudioteamservices\" ApiConnection - raw REST passthrough (/httprequest), typed work-item V2 get, comments, relation filtering (Hierarchy/Related), field-name quirks (dotted vs underscore), caps, skip/exclude bookkeeping, and the fetch -> Liquid transform -> PPTX (InvokeFunction + Blob) status-deck pipeline. Use when a workflow reads Epics/Integration Requests/RAID items from ADO or builds on wf-ado-ir-fetch, wf-ado-spec-transform, wf-ado-status-master or wf-ado-ppt-generator."
metadata:
  title: "Azure DevOps connector & status-deck pipeline"
  status: "proposed"
  since: "1.2.0"
  phase: "build"
  source-phase: "build"
  profiles: "B"
  group: "logicapps"
  legacy-name: "logicapp-ado-connector"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Azure DevOps connector & status-deck pipeline

Read Azure DevOps work items with the managed visualstudioteamservices ApiConnection (raw /httprequest, typed v2 work item, comments), handle field-name quirks, cap fan-out, keep skip/exclude bookkeeping, and run the fetch -> Liquid -> PPTX (InvokeFunction + Blob) status-deck pipeline.

## When to use

- A workflow reads Epics / Integration Requests / RAID items from ADO
- Building on wf-ado-ir-fetch, wf-ado-spec-transform, wf-ado-status-master or wf-ado-ppt-generator

## Load first

Read these skills before this one: `standards-project`, `logicapps-actions-connector`, `logicapps-http-api`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ADO-01** `must` - Actions are type ApiConnection with host.connection.referenceName visualstudioteamservices and queries.account = ADO organisation from the request (never hard-coded).
- **ADO-02** `must` - The managedApiConnections entry is absent from connections.json (GAP): obtain it from a designer export / deployed app, keep it secret-free, document it. Do not invent the JSON.
- **ADO-03** `must` - encodeURIComponent on project and id path segments; typeName for the typed call comes from the raw call's fields['System.WorkItemType'] with a default.
- **ADO-04** `must` - Raw REST fields are dotted (System.AssignedTo); the typed v2 call returns underscores (System_State, Custom_*). Keep a mapping note in the Liquid map header.
- **ADO-05** `must` - Read /httprequest results defensively: coalesce(body('A')?['relations'], body('A')?['body']?['relations'], json('[]')) (same for fields).
- **ADO-06** `info` - Relations: rel System.LinkTypes.Hierarchy-Forward = children, System.LinkTypes.Related = related; ids via int(last(split(item()?['url'], '/'))). Comments are HTML.
- **ADO-07** `must` - Cap fan-out explicitly (children take 50, related take 25) and report what was dropped.
- **ADO-08** `must` - Foreach over work items is Sequential because iterations append to irs/related/skipped.
- **ADO-09** `must` - Per item: Scope_process_item + sibling Record_skipped_item (runAfter Failed/TimedOut); excluded items recorded with a reason; final Response runs after [Succeeded, Failed, TimedOut, Skipped] returning {irs, related, epic, skipped}. Statuses: 200 data, 422 nothing to fetch (with hint), 500 Catch.
- **ADO-10** `must` - Status-deck pipeline: master per epic -> fetch -> spec-transform (Liquid JsonToJson, {request, bundle} -> {spec, warnings, assets}) -> keyed specs; then sequentially ppt-generator per spec (read deck blob -> InvokeFunction GenerateAdoStatusPptFunction -> uploadBlob -> archive previous week). previewOnly returns specs without decks.
- **ADO-11** `should` - Compute the deck file name (period/week stamp from the Thursday of report_date, 13 periods of 4 weeks) in one place and unit-test year-end and week-53 dates.
- **ADO-12** `must` - Use the skAdoPptStorageContainerName setting instead of the literal 'test' container.

## Contract (capability routing)

- Provides: `connector:visualstudioteamservices`
- Modes: create

## Checklist

- [ ] **ADO-CL-1** queries.account from the request; no org/project literals
- [ ] **ADO-CL-2** connections.json entry exists and is secret-free
- [ ] **ADO-CL-3** Both field-name styles and flat/wrapped responses handled
- [ ] **ADO-CL-4** Fan-out capped; per-item Scope + skipped list
- [ ] **ADO-CL-5** Sequential where variables are appended

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - ADO-DT-calls Calls (all verified)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `connection.visualstudioteamservices`, `op.visualstudioteamservices.*`, `action.apiConnection`, `pattern.adoStatusPipeline`, `expr.pattern.flatOrWrapped`, `expr.pattern.idFromUrl`, `expr.pattern.withinDays`, `expr.pattern.weekStamp`, `cond.pattern.typeAndStateFilter`, `loop.foreach.capped`, `op.azureBlob.*`, `action.invokeFunction`, `action.liquid`, `finding.F-007`, `finding.F-008`, `finding.F-017`, `finding.F-025`.

## Related skills

`logicapps-transform-liquid`, `logicapps-transform-custom-code`, `design-decomposition`, `logicapps-catalog`

## Next

`logicapps-http-api`

Machine-readable rules: `assets/rules.json`.

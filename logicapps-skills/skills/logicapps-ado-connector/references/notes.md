<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Azure DevOps connector & status-deck pipeline - notes

## Azure DevOps connector & status-deck pipeline

Load `standards-project` (StarterKit profile), `logicapps-actions-connector`, `logicapps-http-api`. Evidence: `wf-ado-ir-fetch`, `wf-ado-spec-transform`, `wf-ado-status-master`, `wf-ado-ppt-generator`, `Artifacts/Maps/ado-status-spec.liquid`, `docs/ado-status-dashboard-setup.md`.

## 1. Connection (managed, NOT a built-in provider)

Actions are `type: ApiConnection` with `host.connection.referenceName: "visualstudioteamservices"` and `queries.account` = ADO organisation (taken from the request, never hard-coded). This is the managed-connector exception in `logicapps-actions-connector`.

## 2. Calls (all verified)

| Typed work item | `get /_apis/wit/v2/workitems/<id>` + `queries: account, project, typeName` |

| Comments | `get /_apis/wit/workitems/<id>/comments` + `queries: account, project, order: "desc", includeDeleted: false` |

- `typeName` is required by the typed call: take it from the raw call (`fields['System.WorkItemType']`) with a default, as `Get_epic_related_work_item_details_(V2)` does.

## 3. Response-shape quirks (read defensively)

- Raw REST fields are dotted (`System.AssignedTo`); the typed V2 call returns underscores (`System_State`, `Custom_iARBActualDate`). Keep a mapping note in the Liquid map header (the existing map does).

- Relations: `Query where equals(item()?['rel'], 'System.LinkTypes.Hierarchy-Forward')` = children, `'System.LinkTypes.Related'` = related. Ids: `Select` with `@int(last(split(item()?['url'], '/')))`.

- Recency flags: `greater(ticks(field), ticks(addDays(utcNow(), -7)))`, guarded with `empty(field)`.

## 4. Loops, caps, bookkeeping (`wf-ado-ir-fetch`)

- Cap fan-out explicitly: children `take(ids, 50)`, related `take(ids, 25)`.

- Per item: `Scope_process_item` + sibling `Record_skipped_item` (`runAfter` Failed/TimedOut) so one bad ticket does not fail the run; filtered items go to `Record_excluded_item` with a reason. The final `Response` runs after `[Succeeded, Failed, TimedOut, Skipped]` and returns `{ irs, related, epic, skipped }`.

- Type/state filter is a set test (see `logicapps-conditions`): `not(contains('|done|closed|cancelled|…|', concat('|', toLower(state), '|')))`.

## 5. Status-deck pipeline (parent/child, `design-decomposition`)

- Deck file name embeds a period/week stamp `YYYY-Pnn` + `W<n>` (13 periods of 4 weeks, `min(...,13)`) derived from the Thursday of the `report_date` week (`Compose_iso_thursdays`, `Compose_deck_file_name`). The same long expression is duplicated for the previous week; compute both from one Select/function and unit-test year-end and week-53 dates.

- Container name is currently the literal `"test"` in `wf-ado-ppt-generator` although `skAdoPptStorageContainerName` exists in the settings sample - use the setting.

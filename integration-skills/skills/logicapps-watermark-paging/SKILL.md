---
name: logicapps-watermark-paging
description: "Incremental pull-sync pattern for Logic Apps Standard - page through a REST/OData source with Until + nextLink, keep a \"last watermark\" document in Cosmos DB, filter each page by that watermark, merge pages into one collection, then upsert each record into Azure SQL (select-then-insert-or-update) and persist the new watermark. Use when syncing an external system (LeanIX, ERP, SaaS API) into a database on a schedule, or reviewing/cloning one of the wf-leanix-sync-* workflows."
metadata:
  title: "Watermark paging sync (Source API -> Cosmos watermark -> Azure SQL)"
  status: "proposed"
  since: "1.2.0"
  phase: "build"
  source-phase: "build"
  profiles: "B"
  group: "logicapps"
  legacy-name: "logicapp-watermark-paging-sync"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Watermark paging sync (Source API -> Cosmos watermark -> Azure SQL)

Incremental pull-sync: page a REST/OData source with Until + nextLink, keep a last-watermark document in Cosmos DB, filter pages by the watermark, merge, upsert each record into Azure SQL (select-then-insert-or-update) and persist the new watermark last.

## When to use

- Syncing an external system (LeanIX, ERP, SaaS API) into a database on a schedule
- Reviewing or cloning one of the wf-leanix-sync-* workflows

## Load first

Read these skills before this one: `standards-project`, `logicapps-loops`, `logicapps-actions-connector`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **WMK-01** `must` - Store lastWatermark as Unix epoch seconds: div(sub(ticks(newWatermark), ticks('1970-01-01T00:00:00Z')), 10000000); read back with addSeconds('1970-01-01T00:00:00Z', int(lastWatermark)).
- **WMK-02** `must` - One watermark document per entity, id = the <src><Entity>WatermarkName setting; define the partition key explicitly on first create.
- **WMK-03** `must` - Update the watermark after the record loop succeeded, never before (idempotent upserts make re-runs safe).
- **WMK-04** `must` - A SetVariable cannot reference its own variable: merge pages through tmpCollection.
- **WMK-05** `must` - Detect an Until limit exit after the loop (stopLooping still false) and fail/log without advancing the watermark.
- **WMK-06** `mustNot` - Interpolate API values into SQL query text; use parameters (UNVERIFIED name) or a procedure.
- **WMK-07** `must` - Settings per entity: <src>...WatermarkName, ...NextPageUrl (incl. $filter/$orderby/$top), ...SqlTableName; shared ...CosmosDatabaseId, ...CosmosContainerId, ...ApiAuthToken (Key Vault ref).
- **WMK-08** `should` - Collapse Condition_watermark_exists into one upsert; move the literal bootstrap watermark to a setting; use ?[] in column maps.
- **WMK-09** `info` - Whole-collection merge holds all pages in a variable; fine for thousands of rows, move to batched windows (P3) when approaching variable size limits.

## Procedure

1. **Initialize_variables: watermarkName, nextPageUrl (first-page app setting), collection[], tmpCollection[], counter=1, newWatermark, stopLooping=false, watermark**
2. **Get_items-Watermarks: Cosmos QueryDocuments by id = watermarkName (body()?['items'], empty on first run)**
3. **Set_variable_watermark: addSeconds(epoch, lastWatermark) -> ISO string, else the bootstrap default (move to an app setting)**
4. **Until stopLooping (limit 30 / PT1H): GET page (Chunked, Basic auth from Key Vault setting) -> ParseJson (@@odata keys, nullable columns) -> counter=1: newWatermark = updatedAt of first item (source ordered desc - inferred, confirm $orderby) -> set nextPageUrl -> Query updatedAt > watermark -> tmpCollection = collection; collection = union(tmpCollection, filtered) -> continue only if nothing filtered out AND startsWith(nextPageUrl,'https') -> counter++**
5. **For_each record (repetitions 5): executeQuery by business key -> length(first(result)) = 0 ? insertRow : inner Foreach (repetitions 1) updateRows(primaryKey); table names from settings; constants only in the column map; secondary writes (Cosmos EAH, E2E tables) each in their own If**
6. **Persist the watermark (CreateOrUpdateDocument, isUpsert true, lastWatermark = epoch seconds) only after all records were written**
7. **Response-Success 200; Scope-Catch must respond/terminate (today it does not)**

## Contract (capability routing)

- Provides: `pattern:watermark-paging`
- Modes: create

## Checklist

- [ ] **WMK-CL-1** Until has count + timeout and a post-loop limit check
- [ ] **WMK-CL-2** Watermark written only after the record loop succeeded
- [ ] **WMK-CL-3** partitionKey defined on first run
- [ ] **WMK-CL-4** SQL values parameterised (or flagged UNVERIFIED)
- [ ] **WMK-CL-5** API token is a Key Vault reference; no literal watermark/URLs
- [ ] **WMK-CL-6** Catch surfaces the failure to the caller

## References

Open only the file you need:

- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.P15`, `loop.until.paging`, `op.azureCosmosDB.QueryDocuments`, `op.azureCosmosDB.CreateOrUpdateDocument`, `op.sql.executeQuery`, `op.sql.insertRow`, `op.sql.updateRows`, `endpoint.leanixOData`, `expr.pattern.epochSeconds`, `cond.pattern.nothingFilteredOut`, `cond.pattern.rowNotExists`, `appsetting.leanixFamily`, `appsetting.leanixCosmosDatabaseId`, `appsetting.leanixApiAuthToken`, `finding.F-003`, `finding.F-006`, `finding.F-011`, `finding.F-012`, `finding.F-013`, `finding.F-019`, `finding.F-020`, `finding.F-022`.

## Related skills

`design-integration-patterns`, `logicapps-error-handling`, `logicapps-settings-connections`, `logicapps-catalog`

## Next

`design-integration-patterns (P14 parent)`, `logicapps-error-handling`

Machine-readable rules: `assets/rules.json`.

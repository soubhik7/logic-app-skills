<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Watermark paging sync (Source API -> Cosmos watermark -> Azure SQL) - notes

## 1. Watermark store (Cosmos DB, `connectionName: AzureCosmosDB`)

`operationId: QueryDocuments`; result is `body(...)?['items']` (array; empty on first run). Persist with `operationId: CreateOrUpdateDocument`, `"isUpsert": true`, `item` = JSON string `{ id, partitionKey, lastWatermark }`.

## 2. Paging loop (Until)

1. `Http` GET `@variables('nextPageUrl')`, `retryPolicy`, `contentTransfer: Chunked`, auth header from an app setting (`Authorization: Basic @{appsetting('...')}` - the setting must be a Key Vault reference).

2. `ParseJson` of the page. OData keys need the `@@` escape in the schema: `"@@odata.nextLink"`; read it with `?['@odata.nextLink']`. Nullable columns: `"type": ["string","null"]`.

3. `If counter = 1` -> `newWatermark` = `updatedAt` of `first(page.value)` (the logic assumes the source URL orders by `updatedAt` descending - inferred from the stop test, confirm the `$orderby` in the `…NextPageUrl` setting - so page 1 item 1 is the new high-water mark).

4. `Set nextPageUrl` from `@odata.nextLink`.

5. `Query` page `where greater(item()?['<Entity>_updatedAt'], variables('watermark'))` (ISO-8601 strings compare lexicographically).

6. Merge: `Set tmpCollection = collection`, then `Set collection = union(tmpCollection, filteredPage)`. A SetVariable cannot reference its own variable, hence the temp variable.

7. Stop test (`If`): continue only when *nothing was filtered out* (`length(page.value) = length(filtered)`) and `startsWith(nextPageUrl,'https')`; otherwise `stopLooping = true`.

8. `IncrementVariable counter`.

## 3. Upsert into SQL (`connectionName: sql`)

`For_each` over `collection` (`concurrency.repetitions: 5`): `executeQuery` (`SELECT * FROM <table> WHERE [key] = '<id>'`) -> `If length(first(result)) = 0` -> `insertRow` (`tableName`, `setColumns`) else inner `Foreach` over the found row(s) (`repetitions: 1`) -> `updateRows` (`primaryKey`).

- Table names come from `@appsetting('<src><Entity>SqlTableName')`.

- Hard-wire constants (`app_type: "Mars App"`) only in the column map.

- Dataobject/interface variants add per-record secondary writes (Cosmos EAH documents, E2E tables); keep each in its own `If` so one target failing is visible in `result()`.

## Settings (per entity)

`<src>…WatermarkName`, `…NextPageUrl` (first-page URL incl. `$filter/$orderby/$top`), `…SqlTableName`, shared `…CosmosDatabaseId`, `…CosmosContainerId`, `…ApiAuthToken` (secret). All five env files (`logicapps-settings-connections`).

## Findings in the current workflows (fix when touching them; raise an AMEND/CORRECTION if recurring)

1. `executeQuery` builds SQL by string interpolation of an API value (`'@{items('For_each')?['…_id']}'`) -> injection/escaping risk; use query parameters (UNVERIFIED parameter name: `queryParameters`, confirm via designer export).

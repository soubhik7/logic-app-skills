# LLD ADF - D002145 - Daily Sales Orders Load to Data Lake

| Metadata | Details |
| :--- | :--- |
| **WRICEF ID / Request ID** | D002145 / REQ_01377 |
| **Documents (HLD / Functional Specs)** | [HLD - D002145 - Sales Data Platform](https://confluence.internal.net/wiki/spaces/DP/pages/7712004/HLD-D002145) |
| **Product Requirement** | Sales Analytics Foundation (Release 2.0) |
| **Solution Architect** | @Solution Architect |
| **Documented by** | @Data Engineering Lead |
| **Delivery Team** | @Data Platform Delivery |
| **Segment** | Petcare / Commercial |

---

# 1. Introduction

## 1.1 Project Summary
The Daily Sales Orders Load copies the sales order tables of the order management database (Azure SQL) into the raw zone of the Azure Data Lake (ADLS Gen2) as Parquet, once a day. It replaces a legacy SSIS job and is driven by a control table, so a table is added by inserting a row, not by changing a pipeline.

## 1.2 Document Objectives
This Low-Level Design (LLD) specifies the technical implementation for developers and automated builders:
- Pipelines, triggers, parameters and variables.
- Step-by-step activity flows, dependencies and error handling.
- Linked services and datasets to use, and the secrets they read.
- Logging, notification and retry policy.
- Volumes and test scenarios.

## 1.3 Change History & Version Control

| Version | Date | Author | Description of Change |
| :--- | :--- | :--- | :--- |
| 0.1 | 2026-11-10 | Data Engineering | Initial technical draft |
| 1.0 | 2026-11-24 | Lead Architect | Approved for build and testing |

---

# 3. Technical Scope

| Interface ID | Interface Name | Source App | Source Format | Source Protocol | Target App | Target Format | Target Protocol | Criticality | SLA | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| REQ_01377 | Daily Sales Orders Load | Order Management DB (Azure SQL) | Relational tables | SQL (TDS) | ADLS Gen2 raw zone | Parquet | ABFS (HTTPS) | High | Done by 05:00 UTC | Medium |

Out of scope: the curated / gold zone, Power BI datasets and the historical back-load (separate request).

---

# 4. Azure Data Factory Architecture

## 4.1 Environments & Resources

| Environment | Resource Group | Data Factory | Storage Account | Key Vault |
| :--- | :--- | :--- | :--- | :--- |
| **Dev / Non-Prod** | `rg-marsdp-np-eu2-01` | `adf-marsdp-np-eu2-01` | `stmarsdpnpeu201` | `kv-marsdp-np-eu2-01` |
| **Test / QA** | `rg-marsdp-test-eu2-01` | `adf-marsdp-test-eu2-01` | `stmarsdptesteu201` | `kv-marsdp-test-eu2-01` |
| **Production** | `rg-marsdp-prod-eu2-01` | `adf-marsdp-prod-eu2-01` | `stmarsdpprodeu201` | `kv-marsdp-prod-eu2-01` |

## 4.2 Pipelines & Artifacts

| # | Artifact | Names / Identifiers |
| :--- | :--- | :--- |
| 1 | **Pipelines** | 1. `PL_Sales_Orders_Load` (orchestrator)<br>2. `PL_Sales_Copy_Table` (child, one table) |
| 2 | **Trigger** | `TR_Sales_Orders_Daily` - schedule, daily 02:00 UTC, starts `PL_Sales_Orders_Load` |
| 3 | **Linked services** | `LS_AzureSql_OrderMgmt` (Key Vault secret `sql-ordermgmt-connection`)<br>`LS_AdlsGen2_Raw` (managed identity)<br>`LS_KeyVault` |
| 4 | **Datasets** | `DS_Sql_Table` (parameters `SchemaName`, `TableName`)<br>`DS_Adls_Parquet` (parameters `TableName`, `RunDate`)<br>`DS_Sql_Control` (table `etl.TableList`) |
| 5 | **Global parameters** | `NotifyUrl` (notification endpoint, not a secret)<br>`Environment` (`np` / `test` / `prod`) |
| 6 | **Stored procedure** | `etl.usp_LogLoad` (writes one audit row per table) |

## 4.3 Naming
Pipelines `PL_<Domain>_<Action>`, datasets `DS_<Store>_<Kind>`, linked services `LS_<Store>_<Name>`, triggers `TR_<Domain>_<Schedule>`. Activity names are `Verb_Object` in PascalCase with underscores, exactly as written in section 11.

---

# 4.4 Logging & Exception Handling

Each table writes one row to `etl.LoadLog` through `etl.usp_LogLoad`, on success and on failure. The orchestrator posts a single notification when any table failed.

| Field | Success row | Failure row |
| :--- | :--- | :--- |
| **PipelineRunId** | `@pipeline().RunId` | `@pipeline().RunId` |
| **TableName** | `@pipeline().parameters.TableName` | `@pipeline().parameters.TableName` |
| **Status** | `Succeeded` | `Failed` |
| **RowsCopied** | `@activity('Copy_Table_To_Raw').output.rowsCopied` | `0` |
| **ErrorMessage** | empty | `@activity('Copy_Table_To_Raw').error.message` |
| **LoadDate** | `@pipeline().parameters.RunDate` | `@pipeline().parameters.RunDate` |

Retry policy: Copy activity 3 retries, 30 seconds apart, timeout `0.02:00:00`. Lookup and stored procedure activities: 2 retries, 30 seconds, timeout `0.00:10:00`.

---

# 11. Pipeline Process Details

## Pipeline 1: `PL_Sales_Orders_Load` (schedule trigger, orchestrator)

Parameters: `RunDate` (string, default `@formatDateTime(utcNow(), 'yyyy-MM-dd')`).
Variables: `FailedTables` (array).

1. **Trigger (`TR_Sales_Orders_Daily`)**:
   - Schedule, every 1 day at 02:00 UTC.
   - Passes `RunDate` = `@formatDateTime(trigger().scheduledTime, 'yyyy-MM-dd')`.
2. **Lookup the tables to load (`Lookup_Table_List`)**:
   - Dataset `DS_Sql_Control`, query `SELECT SchemaName, TableName FROM etl.TableList WHERE IsActive = 1`.
   - Return all rows (First row only: off).
3. **Load each table (`ForEach_Table`)**:
   - Items: `@activity('Lookup_Table_List').output.value`.
   - Run in parallel, batch count 5.
   - Inside the loop:
     1. **Execute child (`Execute_Copy_Table`)**: runs `PL_Sales_Copy_Table`, waits for completion, with parameters `SchemaName` = `@item().SchemaName`, `TableName` = `@item().TableName`, `RunDate` = `@pipeline().parameters.RunDate`.
     2. **If the child failed (`Record_Failed_Table`)**: Append variable `FailedTables` with `@item().TableName`, runs after `Execute_Copy_Table` **failed**.
4. **Check for failures (`If_Any_Table_Failed`)**:
   - Runs after `ForEach_Table` **completed** (success or failure).
   - Condition: `@greater(length(variables('FailedTables')), 0)`.
   - **If True**:
     1. **Notify the support team (`Notify_Failure`)**: Web activity, POST to `@pipeline().globalParameters.NotifyUrl`, header `Content-Type: application/json`, body `{"pipeline": "@{pipeline().Pipeline}", "runId": "@{pipeline().RunId}", "failedTables": @{variables('FailedTables')}}`.
     2. **Fail the run (`Fail_Run`)**: Fail activity after `Notify_Failure` (completed), message `Load failed for: @{join(variables('FailedTables'), ', ')}`, error code `LOAD_FAILED`.
   - **If False**: no activity.

---

## Pipeline 2: `PL_Sales_Copy_Table` (called by Pipeline 1)

Parameters: `SchemaName` (string), `TableName` (string), `RunDate` (string).

1. **Copy the table to the lake (`Copy_Table_To_Raw`)**:
   - Source: `DS_Sql_Table` (`SchemaName`, `TableName`), query `SELECT * FROM [@{pipeline().parameters.SchemaName}].[@{pipeline().parameters.TableName}]`.
   - Sink: `DS_Adls_Parquet` (`TableName`, `RunDate`), path `raw/sales/<TableName>/<RunDate>/`, Parquet, Snappy compression.
   - Retry 3, interval 30 seconds, timeout `0.02:00:00`.
2. **Log success (`Log_Success`)**:
   - Stored procedure `etl.usp_LogLoad`, runs after `Copy_Table_To_Raw` **succeeded**.
   - Parameters: `RunId`, `TableName`, `Status` = `Succeeded`, `RowsCopied`, `ErrorMessage` = empty, `LoadDate`, as in section 4.4.
3. **Log failure (`Log_Failure`)**:
   - Stored procedure `etl.usp_LogLoad`, runs after `Copy_Table_To_Raw` **failed**.
   - Parameters: `Status` = `Failed`, `RowsCopied` = 0, `ErrorMessage` = the copy error, as in section 4.4.
4. **Fail the child (`Fail_Child`)**:
   - Fail activity, runs after `Log_Failure` **succeeded**, so the orchestrator sees the failure.
   - Message `Copy failed for @{pipeline().parameters.TableName}`, error code `COPY_FAILED`.

---

# 12. Security & Connectivity Details

| Resource | Authentication Type | Secret / Key Vault Reference |
| :--- | :--- | :--- |
| **Data Factory -> Azure SQL** | SQL authentication from Key Vault | Secret: `sql-ordermgmt-connection` (read through `LS_KeyVault`) |
| **Data Factory -> ADLS Gen2** | System-assigned managed identity (RBAC: `Storage Blob Data Contributor`) | Managed identity |
| **Data Factory -> Key Vault** | System-assigned managed identity (RBAC: `Key Vault Secrets User`) | Managed identity |
| **Data Factory -> Notification endpoint** | Anonymous, URL is a global parameter with no secret | `NotifyUrl` |

No secret is written in a pipeline, dataset or parameter file. The self-hosted integration runtime is not needed: Azure SQL allows the Azure Data Factory managed network.

---

# 13. Sample Data

## 13.1 Control table `etl.TableList`

| SchemaName | TableName | IsActive |
| :--- | :--- | :--- |
| `sales` | `SalesOrderHeader` | 1 |
| `sales` | `SalesOrderLine` | 1 |
| `sales` | `Customer` | 1 |
| `sales` | `LegacyOrder` | 0 |

## 13.2 Lookup output used by `ForEach_Table`
```json
{
  "count": 3,
  "value": [
    { "SchemaName": "sales", "TableName": "SalesOrderHeader" },
    { "SchemaName": "sales", "TableName": "SalesOrderLine" },
    { "SchemaName": "sales", "TableName": "Customer" }
  ]
}
```

## 13.3 Target layout
```
raw/sales/SalesOrderHeader/2026-12-22/part-00000.snappy.parquet
raw/sales/SalesOrderLine/2026-12-22/part-00000.snappy.parquet
raw/sales/Customer/2026-12-22/part-00000.snappy.parquet
```

---

# 17. Testing Section

| Test Case ID | Scenario Description | Input | Expected Result |
| :--- | :--- | :--- | :--- |
| **TC_SAL_01** | Happy path | 3 active tables, all reachable | 3 Parquet folders for `RunDate`; 3 `Succeeded` rows in `etl.LoadLog`; run succeeds; no notification. |
| **TC_SAL_02** | One table missing | `TableName` that does not exist in the source | `Log_Failure` writes a `Failed` row; `Fail_Child` fails the child; the other tables still load; `Notify_Failure` posts; `Fail_Run` fails with `LOAD_FAILED`. |
| **TC_SAL_03** | Transient SQL error | Source unavailable for under 90 seconds | The copy retries (3 x 30 s) and succeeds; one `Succeeded` row. |
| **TC_SAL_04** | Inactive table | `IsActive = 0` | The table is not looked up and no folder is written. |
| **TC_SAL_05** | Re-run for the same day | Trigger the pipeline twice with the same `RunDate` | The second run overwrites the same folder; no duplicate files. |

---

# 18. Volumetric & Non-Functional Requirements

| Metric | Target Value |
| :--- | :--- |
| **Tables in the control table** | 3 now, up to 40 within a year |
| **Rows per table per day** | up to 8 million (largest: `SalesOrderLine`) |
| **Total volume per day** | ~6 GB source, ~1.5 GB Parquet |
| **Run window** | Start 02:00 UTC, finish before 05:00 UTC |
| **Recovery Point Objective (RPO)** | 24 hours (the next run reloads the day) |
| **Recovery Time Objective (RTO)** | < 4 hours (manual re-run of the failed tables) |

---

# 19. Open Items

| # | Question | Proposed default |
| :--- | :--- | :--- |
| Q1 | Who receives the failure notification? | The data platform support channel behind `NotifyUrl`; confirm the endpoint per environment before the build. |
| Q2 | Should a failed table be retried by the orchestrator, or only by the Copy activity retry? | Copy retry only (3 x 30 s); re-run failed tables by hand. |
| Q3 | Is a row-count check against the source required after the copy? | No; `RowsCopied` is logged for later reconciliation. |

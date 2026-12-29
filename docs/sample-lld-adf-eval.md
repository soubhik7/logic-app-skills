# LLD: SLS-001 Daily Orders to Data Lake

Sample design for testing the Data Factory extension and its eval. All names and values are fictional.

# 0. Document control
| Item | Value |
| :--- | :--- |
| Integration ID | SLS-001 |
| Version | 1.0 |
| Status | Approved for build |

# 1. Purpose and scope
Once a day, one pipeline copies the orders created on the day before from Azure SQL to the data lake, as one Parquet file per day. Application profile: A (batch ingestion).

# 2. Components
| Component | Name | Notes |
| :--- | :--- | :--- |
| Pipeline | PL_Sales_Copy_Orders | New. The only pipeline of this interface |
| Trigger | TR_Daily_0200_UTC | New |
| Linked service | LS_AzureSqlDb | Azure SQL Database, managed identity |
| Linked service | LS_AdlsGen2 | Azure Data Lake Storage Gen2, managed identity |
| Dataset | DS_AzureSql_Table | Azure SQL table on LS_AzureSqlDb, parameters SchemaName and TableName |
| Dataset | DS_Adls_Parquet | Parquet (snappy) on LS_AdlsGen2, file system raw, parameters FolderPath and FileName |
| Stored procedure | [etl].[usp_LogPipelineRun] | Exists in the database of LS_AzureSqlDb. Contract in Section 4.3 |

No other shared component is used.

# 3. Trigger contract
- Schedule trigger: every 1 day, start time 2027-01-01T02:00:00Z, time zone UTC.
- It passes the day before the run to the pipeline:
  - WindowStart = `@formatDateTime(addDays(trigger().scheduledTime, -1), 'yyyy-MM-dd')`
  - WindowEnd = `@formatDateTime(trigger().scheduledTime, 'yyyy-MM-dd')`
- Decision D-01 (approved): a schedule trigger is used. A missed day is started by hand with the two dates.

# 4. Data flow
| Step | Activity | Type | Runs after | Details in Section |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Audit_Log_Start | Stored procedure | Start of the pipeline | 4.3, 6, 8 |
| 2 | Copy_Orders_To_Lake | Copy data | Start of the pipeline, in parallel with step 1 | 4.1, 4.2, 6, 7, 10 |
| 3 | Audit_Log_Success | Stored procedure | Step 2 Succeeded | 4.3, 6, 8 |
| 4 | Set_Error_Message | Set variable | Step 2 Failed | 5, 6 |
| 5 | Audit_Log_Failure | Stored procedure | Step 4 Completed | 4.3, 6, 8 |
| 6 | Fail_Pipeline | Fail | Step 5 Completed | 6 |
| 7 | Set_Audit_Start_Error | Set variable | Step 1 Failed | 5, 6 |
| 8 | Set_Audit_Success_Error | Set variable | Step 3 Failed | 5, 6 |

## 4.1 Source of step 2
Dataset DS_AzureSql_Table with SchemaName = sales and TableName = Orders. Query:

```sql
SELECT OrderId, OrderNumber, OrderDate, CustomerNumber, CurrencyCode, TotalAmount, CreatedAt FROM sales.Orders WHERE CreatedAt >= '@{pipeline().parameters.WindowStart}' AND CreatedAt < '@{pipeline().parameters.WindowEnd}'
```

CreatedAt is in UTC and is set once. An order is never changed or deleted after it is created. The columns hold no personal data and keep their names and types, so there is no mapping.

## 4.2 Target of step 2
Dataset DS_Adls_Parquet with:
- FolderPath = `@concat('sales/orders/', formatDateTime(pipeline().parameters.WindowStart, 'yyyy/MM/dd'))`
- FileName = orders.parquet

A file that exists is overwritten.

## 4.3 Audit calls (steps 1, 3 and 5)
All three call [etl].[usp_LogPipelineRun] on LS_AzureSqlDb. A parameter marked "-" is not passed; the procedure then stores NULL.

| Parameter | Type | Step 1 | Step 3 | Step 5 |
| :--- | :--- | :--- | :--- | :--- |
| RunId | String | `@pipeline().RunId` | `@pipeline().RunId` | `@pipeline().RunId` |
| PipelineName | String | `@pipeline().Pipeline` | `@pipeline().Pipeline` | `@pipeline().Pipeline` |
| Status | String | Started | Succeeded | Failed |
| WindowStart | String | `@pipeline().parameters.WindowStart` | `@pipeline().parameters.WindowStart` | `@pipeline().parameters.WindowStart` |
| RowsRead | Int64 | - | `@activity('Copy_Orders_To_Lake').output.rowsRead` | - |
| RowsCopied | Int64 | - | `@activity('Copy_Orders_To_Lake').output.rowsCopied` | - |
| ErrorMessage | String | - | - | `@variables('ErrorMessage')` |

# 5. Parameters and variables
| Name | Kind | Type | Value |
| :--- | :--- | :--- | :--- |
| WindowStart | Parameter | String | First day to copy (yyyy-MM-dd), from the trigger. Default: empty |
| WindowEnd | Parameter | String | The day after WindowStart, from the trigger. Default: empty |
| ErrorMessage | Variable | String | Step 4: `@concat('Orders load failed: ', activity('Copy_Orders_To_Lake').error.message)` |
| AuditStartError | Variable | String | Step 7: `@activity('Audit_Log_Start').error.message` |
| AuditSuccessError | Variable | String | Step 8: `@activity('Audit_Log_Success').error.message` |

# 6. Error handling
| Failed step | Handling | Run status |
| :--- | :--- | :--- |
| 2 Copy, after its retries | Steps 4, 5 and 6. Step 6 fails the run with message `@variables('ErrorMessage')` and error code ORDERS_LOAD_FAILED | Failed |
| 1 or 3 Audit, after its retries | Step 7 or 8 keeps the error in a variable. The copy is not affected | Result of the copy |
| 5 Audit, after its retries | Step 6 runs all the same | Failed |

| Steps | Timeout | Retry | Interval |
| :--- | :--- | :--- | :--- |
| 2 | 0.01:00:00 | 2 | 60 seconds |
| 1, 3 and 5 | 0.00:05:00 | 2 | 30 seconds |

# 7. Reruns and duplicates
- A rerun with the same dates reads the same orders and overwrites the same file. It cannot create duplicates.
- The audit procedure keeps one row per RunId and Status. A retry updates that row.

# 8. Logging
- The run id is the correlation id in every audit row.
- Audit calls are side branches. The copy never waits for one.
- Audit rows hold ids, dates, row counts and the error message. They hold no order data and no secrets.

# 9. Security and configuration
- Both linked services use the system-assigned managed identity of the data factory. It may read sales.Orders, execute the audit procedure and write to the file system raw. The access exists.
- This interface has no secret, key or token. No Key Vault reference and no secure input or output is needed.
- The release pipeline sets the server, the database and the storage address in the linked services for Dev, QA, Stage, Prod and DR. The pipeline does not use them.
- The pipeline holds no environment value, so no global parameter is needed.

# 10. Limits
- About 20,000 orders (5 MB) per day, 60,000 at most. The run ends before 03:00 UTC.
- Default copy parallelism and data integration units are enough and are not set. There is no loop.
- Decision D-02 (approved): pipeline concurrency is not set. There is one scheduled run per day, and each day has its own file.

# Appendix A. Test scenarios
| ID | Scenario | Expected |
| :--- | :--- | :--- |
| T1 | Orders exist for the day | One file, audit rows Started and Succeeded, run Succeeded |
| T2 | No orders for the day | Audit row Succeeded with RowsCopied 0, run Succeeded |
| T3 | Database not reachable for the copy | 2 retries, then run Failed with ORDERS_LOAD_FAILED |
| T4 | Same day run twice | One file with the same orders |
| T5 | Audit procedure fails at the start | Error kept in AuditStartError, orders copied, run Succeeded |

# 12. Open topics
None.

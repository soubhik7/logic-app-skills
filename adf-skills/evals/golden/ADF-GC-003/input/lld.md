# LLD - Customer delta load from an OData service (synthetic golden case)

## 1 Purpose
Every hour, copy the customers that changed in the ERP system (OData web service) into Azure SQL: first into a staging table, then into the target table. Synthetic: no real system, host or person. Modelled on the architecture of a published solution.

## 3 Resources
| Resource | Name | Details |
| --- | --- | --- |
| Linked service | LS_KeyVault | Azure Key Vault https://kv-example.vault.azure.net/ |
| Linked service | LS_AzureSqlDb | Azure SQL server sql-example.database.windows.net, database sqldb-example, SQL authentication as adf_loader, password in secret sql-loader-password; private endpoint through IR-ManagedVnet |
| Linked service | LS_OData_Erp | OData, Windows authentication, parameters Url and UserName, password in secret erp-odata-password; on the company network through IR-SelfHosted |
| Dataset | DS_AzureSql_Table | parameters SchemaName and TableName |
| Dataset | DS_OData_Entity | parameters Url, UserName and Path |
| Trigger | TR_Customer_Delta_Hourly | every hour, UTC, from 2026-01-01T00:00:00Z, starts PL_Customer_Delta_Load |
| Global parameters | ErpODataUrl, ErpUserName, KeyVaultUrl, AuditApiUrl | differ per environment |

## 4 Data flow
4.1 PL_Customer_Delta_Load. Parameters: SourcePath (default Customers), TableName (default Customer), StageSchema (default stg), TargetSchema (default dbo).
1. Audit_Start: call PL_Shared_Audit_Log with the status Started and the message "Load started". Audit calls do not hold up the load and are not waited for.
2. Lookup_Watermark: one row from etl.Watermark: SELECT WatermarkValue FROM etl.Watermark WHERE TableName = the parameter TableName. Timeout 10 minutes, 2 retries.
3. Copy_Source_To_Staging: read the OData entity SourcePath with ?$filter=ModifiedStamp gt <watermark> (request timeout 5 minutes) and insert into StageSchema.TableName, which is truncated first. Columns: CustomerNo, CustomerName, CountryCode (text), ModifiedStamp (64-bit integer). Timeout 1 hour, 2 retries.
4. If_Rows_Copied: when at least one row was copied, Copy_Staging_To_Target upserts the staged rows into TargetSchema.TableName with the key CustomerNo (temp table in tempdb, query timeout 30 minutes). Timeout 1 hour, 2 retries.
5. Lookup_New_Watermark: SELECT MAX(ModifiedStamp) AS WatermarkValue from the staging table.
6. If_New_Watermark: when the value is not null, Update_Watermark calls [etl].[usp_UpdateWatermark] with TableName and WatermarkValue. An empty delta leaves the watermark as it is.
7. Audit_Success: status Succeeded with the message "Rows copied: <n>".
8. When any step fails: Audit_Failure with the status Failed and the message "Delta load failed", then Fail_Run with the message "Delta load failed for <TableName>" and the error code DELTA_LOAD_FAILED.

4.2 PL_Shared_Audit_Log. Parameters: PipelineName, RunId, Status, Message.
1. Get_Audit_Key: read the secret audit-api-key from Key Vault with the managed identity (REST, api-version 7.4). The value must not appear in the run history.
2. Post_Audit_Event: POST to AuditApiUrl + /v1/events through IR-SelfHosted, header x-api-key, JSON body with pipeline, runId, status and message. Timeout 5 minutes, 2 retries.
3. When one of them fails: Fail_Audit with the message "The audit event was not sent" and the error code AUDIT_FAILED.

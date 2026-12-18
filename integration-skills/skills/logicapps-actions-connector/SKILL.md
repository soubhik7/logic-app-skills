---
name: logicapps-actions-connector
description: "Built-in ServiceProvider connector actions for Logic Apps Standard in this project - Service Bus (send, complete, dead-letter, abandon, defer), SFTP (upload, get, list, delete, rename), plus Azure Blob and SQL patterns - with exact operationIds, connection names and connections.json wiring. Use when reading from or writing to Service Bus, SFTP, Blob or SQL."
metadata:
  title: "ServiceProvider (built-in connector) actions"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-connector-actions"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# ServiceProvider (built-in connector) actions

Built-in ServiceProvider actions - Service Bus, SFTP, MQ, Azure Blob, Azure SQL, Cosmos DB - plus the managed Azure DevOps ApiConnection exception, with exact operationIds, parameters, connection names and connections.json wiring. Every operation: catalog connectors.json.

## When to use

- Reading from or writing to Service Bus, SFTP, Blob, SQL, Cosmos DB, MQ or Azure DevOps

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CON-01** `must` - Use ServiceProvider (built-in, In-app) connectors, not managed ApiConnection, unless no built-in exists; ask before introducing a new managed connector.
- **CON-02** `must` - connectionName MUST exist under serviceProviderConnections in connections.json (A: serviceBus, Sftp; B: AzureBlob-2 present, sql/AzureCosmosDB missing - add from a designer export).
- **CON-03** `must` - Dead-letter description max 4096 chars -> slice(..., 0, 3700). _(profile A)_
- **CON-04** `must` - lockToken always from triggerBody()?['lockToken'] (splitOn trigger = the single message). _(profile A)_
- **CON-05** `info` - Send retries: default policy is ok; duplicate detection is on - use a stable messageId. _(profile A)_
- **CON-06** `must` - Complete only after the downstream side effect succeeded. Order: side effect -> Complete, with Logger(success) in parallel to Complete (both runAfter the side effect, LOG-14). _(profile A)_
- **CON-07** `must` - SFTP uploads: overWriteFileIfExists false; file name from Set_GeneratedFileName; folder from routing; never log the SSH key; second target = new connection key with its own settings in all env files. _(profile A)_
- **CON-08** `must` - Blob: managed identity; container names from app settings; binary content as {"$content-type", "$content"}; readBlob bytes at body()?['content']?['$content']; archive-then-delete order. _(profile B)_
- **CON-09** `mustNot` - Concatenate request/API data into SQL query text; use parameters (UNVERIFIED parameter name - designer export) or executeStoredProcedure.
- **CON-10** `must` - SQL table names from app settings; executeQuery result = array of result sets (first(body()) = rows); executeStoredProcedure results at resultSets/ResultSets. _(profile B)_
- **CON-11** `must` - Cosmos: databaseId/containerId from app settings; QueryDocuments rows at body()?['items']; CreateOrUpdateDocument item is a JSON string with isUpsert true; QueryDocuments is tagged PREVIEW in the designer - record the decision. _(profile B)_
- **CON-12** `must` - Managed ApiConnection (Azure DevOps): host.connection.referenceName must exist under managedApiConnections; needs access-policy/RBAC deployment. _(profile B)_
- **CON-13** `must` - Publish to Solace with an Http POST to the Solace REST API, Basic auth (SolaceUsername / SolacePassword from Key Vault), topic path built from settings + lookup values, and the headers of the Publishing Application Header Standard in lowercase: solace-delivery-mode: persistent, solace-dmq-eligible: true, solace-user-property-x-correlation-id, -x-business-id, -x-transaction-id, -x-business-app-name, -x-tech-app-name, -x-message-schema, -x-applicable-business-segment (from the segment app setting, e.g. petc-rc); optional -x-custom-value, -x-file-name, -x-publisher-environment (DEV|QA|PRE-PROD|PROD|DR). Header values are propagated unchanged from LoggingData. Copy catalog pattern.solace.restPublish; asset asset.solace-rest-api.
- **CON-14** `must` - Read BAI lookup tables with one Http GET <SqlApiEndpoint>/lookups/asObject?tables=<t1>,<t2> (table names from app settings, APIM subscription key from Key Vault) and read values via body(...)?['lookupsAsObjectResponse']?['lookups']?[<table>]?[<key>]?['value1']. Copy catalog pattern.baiLookup.asObject; asset asset.bai-enterprise-lookup.
- **CON-15** `must` - SharePoint (company SharePoint Integration Standard): use Microsoft Graph over Http with the Logic App's system-assigned managed identity (authentication type ManagedServiceIdentity, audience https://graph.microsoft.com) and the Sites.Selected application permission granted to the specific site - least privilege, no user credentials, no tenant-wide Sites.* grant. The SharePoint connector is allowed only with an approved architecture exception (DEC record with justification, authentication, permission model, ownership and security review); without it, quality-security-review raises a High finding.

## Contract (capability routing)

- Provides: `connector:serviceBus`, `connector:sftp`, `connector:azureBlob`, `connector:sql`, `connector:azureCosmosDB`, `connector:mq`
- Modes: create

## Checklist

- [ ] **CON-CL-1** serviceProviderConnections.<Name> / managedApiConnections.<Name> present with every param as @appsetting()
- [ ] **CON-CL-2** Each appsetting in all env files (secrets as Key Vault refs)
- [ ] **CON-CL-3** Action uses the exact connectionName / referenceName
- [ ] **CON-CL-4** Failure path covered in Catch
- [ ] **CON-CL-5** No literal container/table/database names; no SQL string interpolation
- [ ] **CON-CL-6** SharePoint via Graph + managed identity + Sites.Selected, or an approved exception DEC (CON-15)

## References

Open only the file you need:

- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.serviceProvider`, `action.apiConnection`, `connection.*`, `op.*`, `endpoint.*`, `finding.F-006`, `finding.F-007`, `finding.F-008`.

## Related skills

`logicapps-settings-connections`, `logicapps-error-handling`, `logicapps-ado-connector`, `logicapps-watermark-paging`, `logicapps-catalog`

## Next

`logicapps-settings-connections`, `logicapps-error-handling`

Machine-readable rules: `assets/rules.json`.

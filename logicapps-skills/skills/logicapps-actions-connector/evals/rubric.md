# Judge rubric - logicapps-actions-connector

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| CON-01 | must | Use ServiceProvider (built-in, In-app) connectors, not managed ApiConnection, unless no built-in exists; ask before introducing a new managed connector. |
| CON-02 | must | connectionName MUST exist under serviceProviderConnections in connections.json (A: serviceBus, Sftp; B: AzureBlob-2 present, sql/AzureCosmosDB missing - add from a designer export). |
| CON-03 | must | Dead-letter description max 4096 chars -> slice(..., 0, 3700). |
| CON-04 | must | lockToken always from triggerBody()?['lockToken'] (splitOn trigger = the single message). |
| CON-06 | must | Complete only after the downstream side effect succeeded. Order: side effect -> Complete, with Logger(success) in parallel to Complete (both runAfter the side effect, LOG-14). |
| CON-07 | must | SFTP uploads: overWriteFileIfExists false; file name from Set_GeneratedFileName; folder from routing; never log the SSH key; second target = new connection key with its own settings in all env files. |
| CON-08 | must | Blob: managed identity; container names from app settings; binary content as {"$content-type", "$content"}; readBlob bytes at body()?['content']?['$content']; archive-then-delete order. |
| CON-09 | mustNot | Concatenate request/API data into SQL query text; use parameters (UNVERIFIED parameter name - designer export) or executeStoredProcedure. |
| CON-10 | must | SQL table names from app settings; executeQuery result = array of result sets (first(body()) = rows); executeStoredProcedure results at resultSets/ResultSets. |
| CON-11 | must | Cosmos: databaseId/containerId from app settings; QueryDocuments rows at body()?['items']; CreateOrUpdateDocument item is a JSON string with isUpsert true; QueryDocuments is tagged PREVIEW in the designer - record the decision. |
| CON-12 | must | Managed ApiConnection (Azure DevOps): host.connection.referenceName must exist under managedApiConnections; needs access-policy/RBAC deployment. |
| CON-13 | must | Publish to Solace with an Http POST to the Solace REST API, Basic auth (SolaceUsername / SolacePassword from Key Vault), topic path built from settings + lookup values, and the headers of the Publishing Application Header Standard in lowercase: solace-delivery-mode: persistent, solace-dmq-eligible: true, solace-user-property-x-correlation-id, -x-business-id, -x-transaction-id, -x-business-app-name, -x-tech-app-name, -x-message-schema, -x-applicable-business-segment (from the segment app setting, e.g. petc-rc); optional -x-custom-value, -x-file-name, -x-publisher-environment (DEV\|QA\|PRE-PROD\|PROD\|DR). Header values are propagated unchanged from LoggingData. Copy catalog pattern.solace.restPublish; asset asset.solace-rest-api. |
| CON-14 | must | Read BAI lookup tables with one Http GET <SqlApiEndpoint>/lookups/asObject?tables=<t1>,<t2> (table names from app settings, APIM subscription key from Key Vault) and read values via body(...)?['lookupsAsObjectResponse']?['lookups']?[<table>]?[<key>]?['value1']. Copy catalog pattern.baiLookup.asObject; asset asset.bai-enterprise-lookup. |
| CON-15 | must | SharePoint (company SharePoint Integration Standard): use Microsoft Graph over Http with the Logic App's system-assigned managed identity (authentication type ManagedServiceIdentity, audience https://graph.microsoft.com) and the Sites.Selected application permission granted to the specific site - least privilege, no user credentials, no tenant-wide Sites.* grant. The SharePoint connector is allowed only with an approved architecture exception (DEC record with justification, authentication, permission model, ownership and security review); without it, quality-security-review raises a High finding. |

## NFR criteria

| NFR | Check |
|---|---|
| REL-03 | see skill quality-judging NFR catalogue |
| SEC-01 | see skill quality-judging NFR catalogue |

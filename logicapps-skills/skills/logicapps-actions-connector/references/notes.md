<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# ServiceProvider (built-in connector) actions - notes

## SFTP (`serviceProviderId: /serviceProviders/Sftp`, `connectionName: Sftp`)

- `overWriteFileIfExists: false` is the default standard (a collision then fails -> dead-letter, rather than silently overwriting partner files).

- Never log the SSH key; key comes from Key Vault via `sftp_<instance>_sshPrivateKey`.

## Azure Blob (built-in `/serviceProviders/AzureBlob`) - verified in `wf-ado-ppt-generator`

| `uploadBlob` | `containerName`, `blobName`, `content`, `overrideIfExists` | `content` = `{ "$content-type": "<mime>", "$content": "@body('Fn')?['contentBase64']" }`; `overrideIfExists` is passed as the string `"true"` |

| `readBlob` | `containerName`, `blobName` | bytes at `body('Read')?['content']?['$content']` (base64); the workflow treats a failed read as "no deck yet" (inferred: a missing blob fails the action), so consumers use `runAfter [Succeeded, Failed]` and test `actions('Read')?['status']` |

Connection (verified, `AzureBlob-2`): `parameterSetName: ManagedServiceIdentity`, `parameterValues: { authProvider: { Type: ManagedServiceIdentity }, blobStorageEndpoint: "@appsetting('AzureBlob_2_blobStorageEndpoint')", managedIdentityType: SystemAssigned }`. Container names come from an app setting (`skAdoPptStorageContainerName` exists; `wf-ado-ppt-generator` still hard-codes `"test"` - fix). Assign the Logic App identity `Storage Blob Data Contributor`.

## Azure SQL (built-in `/serviceProviders/sql`) - verified in `wf-leanix-sync-*`, `wf-approved-ir-api`

| `executeQuery` | `query` (string; result = array of result sets, row 1 at `first(body('A'))`) |

| `executeStoredProcedure` | `storedProcedureName`, `storedProcedureParameters` { name: expression }; result at `body('A')?['resultSets']` (also seen as `ResultSets`) |

Table names via `@appsetting('…SqlTableName')`. Existing queries interpolate API values into `query` (`WHERE [app_id] = '@{items(…)}'`) - do not copy; use query parameters (parameter name UNVERIFIED, confirm via designer export) or a stored procedure, as `wf-approved-ir-api` does. Retry: `retryPolicy none` is set on every SQL action today.

## Managed (ApiConnection) connectors

Prefer a built-in provider. A managed connector is acceptable when no built-in exists and is in use: Azure DevOps `visualstudioteamservices` (`type: ApiConnection`, `host.connection.referenceName`, `method`, `path`, `queries`) - see `logicapps-ado-connector`. Its `managedApiConnections` entry is required in `connections.json` (GAP today), plus access-policy/RBAC deployment in the pipeline. Ask the user before introducing a new one.

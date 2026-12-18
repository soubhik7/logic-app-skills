<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Settings, Secrets & Connections - notes

## Secrets: Key Vault references only

- Non-prod vault `<non-prod vault name>`; prod vault differs - copy the prod value from `Prodsettings.json`, never reuse a non-prod URI in prod.

## connections.json

- Every parameter value is an `@appsetting(...)`; no literals.

- `<Key>` is what actions reference as `connectionName` (existing: `serviceBus`, `Sftp`).

## StarterKit app (Profile B) - what is actually in the repo

| `connections.json` | `serviceProviderConnections.AzureBlob-2` only (MSI, `blobStorageEndpoint: @appsetting('AzureBlob_2_blobStorageEndpoint')`). Missing: `sql`, `AzureCosmosDB` (service providers) and `managedApiConnections.visualstudioteamservices` - all referenced by workflows. Export them from the designer/deployed app (no secrets in the file) before relying on a clean checkout. |

| `local.settings.json.sample` | documents the runtime keys (`AzureWebJobsStorage`, `WEBSITE_CONTENTAZUREFILECONNECTIONSTRING`, `WEBSITE_CONTENTSHARE`, `FUNCTIONS_WORKER_RUNTIME=dotnet`, `FUNCTIONS_EXTENSION_VERSION=~4`, `FUNCTIONS_INPROC_NET8_ENABLED=1`, `APP_KIND=workflowApp`, `AzureWebJobsFeatureFlags=EnableMultiLanguageWorker`, `APPLICATIONINSIGHTS_CONNECTION_STRING`) and the app keys `skApprovedStatusName`, `skAdoPptStorageContainerName`, `AzureBlob_2_blobStorageEndpoint` |

| `*settings.json` per env | README promises `Dev/QA/Stage/Prod/DRsettings.json`; none are in the folder. The validator requires them; create/restore before release or record a decision to deviate. |

App settings used by workflows (family -> purpose): `leanix<Entity>WatermarkName`, `…NextPageUrl`, `…SqlTableName`; shared `leanixCosmosDatabaseId`, `leanixCosmosContainerId`, `leanixApiAuthToken` (secret -> Key Vault ref); `skApprovedStatusName` (optional, defaults to `ACCEPTED`); `skAdoPptStorageContainerName`; `AzureBlob_2_blobStorageEndpoint`. Naming: camelCase with a domain prefix (`leanix…`, `sk…`), connection parameters `<ConnectionName>_<param>`.

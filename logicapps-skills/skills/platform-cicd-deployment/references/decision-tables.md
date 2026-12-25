<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# CI/CD & Release - decision tables

## CICD-DT-assets - Repo deployment assets (Profile A)

| asset | purpose |
|---|---|
| manifest.yml | per-env resource names/RGs, tag-name, tag-description, work-item-id, skipSonarScan; bump per release |
| pipelines/Scripts/ReplaceToken.ps1 | replaces #{Token}# in -InputFile from -TokenFile (pipelines/Variables/<Env>Vars); warns on unresolved tokens |
| pipelines/Variables/{Dev,QA,Stage,PROD,DR}Vars | non-secret token values; secrets stay Key Vault refs |
| pipelines/Scripts/sbQueue.ps1 | idempotently creates queues (and topics) from queue.json; existing queues are not modified |
| src/AzureSQL/Routing/<ENV>/routing-data.json, src/AzureSQL/Lookup | routing/lookup data |
| src/Test/Integration | SpecFlow post-deploy checks |
| Profile B: functions/starterkit.csproj, apim/deploy-dev.ps1 | custom code build into the Logic App package; APIM API deployment (run section by section) |

## CICD-DT-failures - Common failures

| symptom | cause |
|---|---|
| Workflow runs but setting empty | token not replaced / missing key in <Env>Vars / setting only in some env files |
| KeyVaultReferenceNotFound | secret missing or Logic App MI lacks Key Vault Secrets User |
| Trigger never fires | queue missing (sbQueue not run), wrong queue name per env, FlowState Disabled, MI lacks Receiver role |
| New queue property not applied | sbQueue.ps1 only creates missing queues |
| Connector action fails right after deploy (B) | connections.json entry missing (sql, AzureCosmosDB, visualstudioteamservices) or API connection access policy not deployed |

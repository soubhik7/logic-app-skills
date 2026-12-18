<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Settings, Secrets & Connections - decision tables

## CFG-DT-files - Files (Profile A)

| file | purpose |
|---|---|
| src/LogicApp/{Dev,QA,Stage,Prod,DR}settings.json | app settings array per environment (keep key sets identical) |
| src/LogicApp/connections.json | serviceProviderConnections (values are @appsetting()) |
| src/LogicApp/host.json | extension bundle, Runtime.Trigger.MaximumRunConcurrency |
| pipelines/Variables/*Vars | token values for ReplaceToken.ps1 (#{Token}# -> value) |
| pipelines/Utilities/ServiceBus/<ENV>/queue.json | queues created by the pipeline |
| src/AzureSQL/Routing/<ENV>/routing-data.json | Smart Router receivers (sellerGln + billToGln) |
| manifest.yml | Azure resource names per env |

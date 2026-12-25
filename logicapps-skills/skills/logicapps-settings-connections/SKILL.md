---
name: logicapps-settings-connections
description: "How configuration is managed in this Logic Apps Standard repo - the five per-environment settings files (Dev/QA/Stage/Prod/DR) and setting names, Key Vault references for secrets, Workflows.<name>.FlowState enable/disable, connections.json serviceProviderConnections, host.json (extension bundle, MaximumRunConcurrency), Service Bus queue/topic entity definitions, routing data, child-workflow URL settings with ##replace-signature##, the platform runtime settings that are never deployed (Guardrails), Profile B local.settings.json sample, and pipeline token values in pipelines/Variables/<Env>Vars (ReplaceToken). Use when adding any app setting, secret, connection, queue, Service Bus entity or route."
metadata:
  title: "Settings, Secrets & Connections"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-settings-connections"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Settings, Secrets & Connections

How configuration is managed: per-environment settings files, Key Vault references, connections.json, host.json, queue definitions, routing data, ReplaceToken - and what the StarterKit repo actually contains and misses.

## When to use

- Adding any app setting, secret, connection, queue or route

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CFG-01** `must` - Settings files: 2-space indent, array of {name, value, slotSetting:false}; identical key sets across Dev/QA/Stage/Prod/DR; env keys DEV/QA/STAGE/PROD/DR.
- **CFG-02** `must` - Env-specific values really differ per env: queue suffix, ServerName, environment, Logic App name, SB/Key Vault names per manifest.yml.
- **CFG-03** `must` - Workflow enable/disable: Workflows.<workflow-folder-name>.FlowState = Enabled|Disabled.
- **CFG-04** `must` - Secrets (keys, connection strings, subscription keys, passwords, Basic-auth tokens, internal URLs stored as secrets) are Key Vault references; never print/commit secret values; never in workflow.json, README, tests or logs.
- **CFG-05** `mustNot` - Reuse a non-prod vault URI in Prod/Stage/DR, or invent a new secret name without asking (it must be provisioned).
- **CFG-06** `must` - connections.json: every parameter value is @appsetting(); the key is what actions reference as connectionName/referenceName.
- **CFG-07** `must` - host.json: MaximumRunConcurrency >= any trigger concurrency.runs; extension bundle Microsoft.Azure.Functions.ExtensionBundle.Workflows [1.*, 2.0.0).
- **CFG-08** `must` - Queue definition: copy queue.json from DEV, change only the name suffix; keep MaxDeliveryCount, LockDuration 0:5:00, duplicate detection 10 min, dead-lettering on expiration. _(profile A)_
- **CFG-09** `must` - Routing data: receivers have two filters (sellerGln, billToGln) that must both match; renaming a key needs workflow + data deployed together. _(profile A)_
- **CFG-10** `must` - StarterKit: export the missing sql, AzureCosmosDB and visualstudioteamservices connections; restore per-env settings files or record the decision; Cosmos connection and LeanIX token as Key Vault references; SQL and Blob via managed identity. _(profile B)_
- **CFG-11** `must` - SFTP connection settings are named <interfaceId>-Sftp-HostAddress, -Port, -Username, -PrivateKey, -RootFolder, -DisableConnectionCache; Username and PrivateKey are Key Vault references (company standard 2026-12-01).
- **CFG-12** `should` - Interface-specific app settings start with the interface id (e.g. I004405-QueueName); names supplied by the LLD are kept verbatim (STD-19). Other Azure-managed WEBSITE_* settings are not written to settings files either (the validator warns); the platform keys of CFG-13 are an error.
- **CFG-13** `mustNot` - Write platform runtime settings to any deployed settings file (Dev/QA/Stage/Prod/DR settings.json, Vars tokens, IaC app settings) - company Guardrails standard: AzureWebJobsStorage, WEBSITE_CONTENTAZUREFILECONNECTIONSTRING, WEBSITE_CONTENTSHARE, WEBSITE_RUN_FROM_PACKAGE, FUNCTIONS_EXTENSION_VERSION, FUNCTIONS_WORKER_RUNTIME, APPINSIGHTS_INSTRUMENTATIONKEY, APPLICATIONINSIGHTS_CONNECTION_STRING, APP_KIND, WEBSITE_VNET_ROUTE_ALL, WEBSITE_ENABLE_SYNC_UPDATE_SITE, WEBSITE_NODE_DEFAULT_VERSION, and any AzureFunctionsJobHost__logging__* override (log level, Application Insights sampling). The platform sets them when the Logic App is created; deploying them has overwritten storage and deleted workflows. Log level and sampling are owned by the Platform Team: declare the workload category and request an exception instead of setting them. local.settings.json (local run only, git-ignored) is exempt.
- **CFG-14** `must` - A child workflow called over HTTP (DEC-11) gets one app setting per environment holding the child's full trigger callback URL with the sig value replaced by the literal placeholder ##replace-signature## (e.g. <interfaceId>-<ChildName>-Url); the central release pipeline finds the placeholder, reads the current trigger signature and writes the real URL at deploy. Never commit a real signature; the setting is not a Key Vault reference because the pipeline rewrites it.

## Procedure

1. **Choose the name per standards (<Entity>-<Purpose>, <connector>_<instance>_<param>; Profile B camelCase domain prefix)**
2. **Add to all environment files (correct value / Key Vault reference each); Profile B also local.settings.json.sample**
3. **Reference only through @appsetting('Name') in workflows or connections.json**
4. **If the pipeline tokenises values, add the token to pipelines/Variables/<Env>Vars**
5. **Run logicapps-validate (fails on settings missing in any env file or used-but-undefined)**

## Contract (capability routing)

- Provides: `pattern:settings-keyvault`, `artifact:servicebus-entity`
- Modes: create
- Produces: `*settings.json`, `connections.json`, `queue.json`

## Checklist

- [ ] **CFG-CL-1** Same keys in all settings files
- [ ] **CFG-CL-2** Secrets only as Key Vault refs
- [ ] **CFG-CL-3** No literals in connections.json; every used connection defined
- [ ] **CFG-CL-4** queue.json / routing / manifest updated if relevant
- [ ] **CFG-CL-5** No platform runtime settings (CFG-13) in deployed settings files; child URL settings use ##replace-signature## (CFG-14)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CFG-DT-files Files (Profile A)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `config.*`, `appsetting.*`, `connection.*`, `rule.R1`, `rule.R2`, `standard.naming.appSettings`, `standard.newSettingTouchList`, `finding.F-007`, `finding.F-008`, `finding.F-009`, `finding.F-019`.

## Related skills

`logicapps-actions-connector`, `platform-cicd-deployment`, `quality-security-review`, `logicapps-validate`, `logicapps-catalog`

## Next

`logicapps-validate`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

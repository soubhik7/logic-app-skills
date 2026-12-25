# Judge rubric - logicapps-settings-connections

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| CFG-01 | must | Settings files: 2-space indent, array of {name, value, slotSetting:false}; identical key sets across Dev/QA/Stage/Prod/DR; env keys DEV/QA/STAGE/PROD/DR. |
| CFG-02 | must | Env-specific values really differ per env: queue suffix, ServerName, environment, Logic App name, SB/Key Vault names per manifest.yml. |
| CFG-03 | must | Workflow enable/disable: Workflows.<workflow-folder-name>.FlowState = Enabled\|Disabled. |
| CFG-04 | must | Secrets (keys, connection strings, subscription keys, passwords, Basic-auth tokens, internal URLs stored as secrets) are Key Vault references; never print/commit secret values; never in workflow.json, README, tests or logs. |
| CFG-05 | mustNot | Reuse a non-prod vault URI in Prod/Stage/DR, or invent a new secret name without asking (it must be provisioned). |
| CFG-06 | must | connections.json: every parameter value is @appsetting(); the key is what actions reference as connectionName/referenceName. |
| CFG-07 | must | host.json: MaximumRunConcurrency >= any trigger concurrency.runs; extension bundle Microsoft.Azure.Functions.ExtensionBundle.Workflows [1.*, 2.0.0). |
| CFG-08 | must | Queue definition: copy queue.json from DEV, change only the name suffix; keep MaxDeliveryCount, LockDuration 0:5:00, duplicate detection 10 min, dead-lettering on expiration. |
| CFG-09 | must | Routing data: receivers have two filters (sellerGln, billToGln) that must both match; renaming a key needs workflow + data deployed together. |
| CFG-10 | must | StarterKit: export the missing sql, AzureCosmosDB and visualstudioteamservices connections; restore per-env settings files or record the decision; Cosmos connection and LeanIX token as Key Vault references; SQL and Blob via managed identity. |
| CFG-11 | must | SFTP connection settings are named <interfaceId>-Sftp-HostAddress, -Port, -Username, -PrivateKey, -RootFolder, -DisableConnectionCache; Username and PrivateKey are Key Vault references (company standard 2026-12-01). |
| CFG-13 | mustNot | Write platform runtime settings to any deployed settings file (Dev/QA/Stage/Prod/DR settings.json, Vars tokens, IaC app settings) - company Guardrails standard: AzureWebJobsStorage, WEBSITE_CONTENTAZUREFILECONNECTIONSTRING, WEBSITE_CONTENTSHARE, WEBSITE_RUN_FROM_PACKAGE, FUNCTIONS_EXTENSION_VERSION, FUNCTIONS_WORKER_RUNTIME, APPINSIGHTS_INSTRUMENTATIONKEY, APPLICATIONINSIGHTS_CONNECTION_STRING, APP_KIND, WEBSITE_VNET_ROUTE_ALL, WEBSITE_ENABLE_SYNC_UPDATE_SITE, WEBSITE_NODE_DEFAULT_VERSION, and any AzureFunctionsJobHost__logging__* override (log level, Application Insights sampling). The platform sets them when the Logic App is created; deploying them has overwritten storage and deleted workflows. Log level and sampling are owned by the Platform Team: declare the workload category and request an exception instead of setting them. local.settings.json (local run only, git-ignored) is exempt. |
| CFG-14 | must | A child workflow called over HTTP (DEC-11) gets one app setting per environment holding the child's full trigger callback URL with the sig value replaced by the literal placeholder ##replace-signature## (e.g. <interfaceId>-<ChildName>-Url); the central release pipeline finds the placeholder, reads the current trigger signature and writes the real URL at deploy. Never commit a real signature; the setting is not a Key Vault reference because the pipeline rewrites it. |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |

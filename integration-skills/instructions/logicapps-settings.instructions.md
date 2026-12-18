---
applyTo: "**/*settings*.json,**/local.settings.json,**/host.json,**/connections.json"
description: "App settings, host settings, connections, and per-environment settings files"
---

# App settings and per-environment settings files

Rules for app settings, connection metadata and host configuration (skill `logicapps-settings-connections`). The rule text lives in the skills: this file points at rule ids and never restates or changes them.

- A new setting goes into all five environment files (`Devsettings.json`, `QAsettings.json`, `Stagesettings.json`, `Prodsettings.json`, `DRsettings.json`) with the same name; values differ per environment only (CFG-01).
- Secrets are Key Vault references (`@Microsoft.KeyVault(SecretUri=...)` or `@Microsoft.KeyVault(VaultName=...;SecretName=...)`), never values (SEC-01, CFG-04).
- Never write platform runtime settings to a deployed settings file: `AzureWebJobsStorage`, `WEBSITE_CONTENT*`, `WEBSITE_RUN_FROM_PACKAGE`, `FUNCTIONS_*`, `APP_KIND`, Application Insights keys, `AzureFunctionsJobHost__logging__*` and the rest of CFG-13. The platform sets them; log level and sampling are requested from the Platform Team. `local.settings.json` (local run only) is exempt.
- `connections.json`: every parameter value is `@appsetting(...)` (CFG-06). Choose one authentication mode per connection: managed identity in Azure where the connector supports it, a Key Vault-referenced connection string otherwise.
- `host.json`: extension bundle `[1.*, 2.0.0)`, and `Runtime.Trigger.MaximumRunConcurrency` at least the highest trigger `concurrency.runs` (CFG-07).
- A child workflow called over HTTP gets a URL setting whose `sig` is the placeholder `##replace-signature##`; the release pipeline injects the real signature (CFG-14).
- Setting and resource names follow `standards-project` (STD-19: LLD names verbatim; STD-22 when the LLD gives none); queue names and their environment suffix follow CFG-02. A setting that traces to no LLD text or approved decision is a reconciliation FAIL (built-not-decided).

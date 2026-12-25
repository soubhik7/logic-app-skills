<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Shared Assets Registry (reuse existing functions, workflows, APIs) - decision tables

## SA-DT-choice - Gap intake choice -> result

| choice | result |
|---|---|
| existing | Asset entry status proposed (PARTIAL in the map until owners approve); artifact state REUSE when reuseAsset is set; workflow calls it via invocation settings |
| new | Asset entry status planned + asset request proposal; capability stays GAP; workflow gets a <TODO:asset ...> stub step; listed in the build report |
| stub | Nothing recorded; <TODO> stub; listed under UNVERIFIED |

## SA-DT-intake - Generic intake questions (every GAP)

| field | question |
|---|---|
| kind | What is the asset? (Azure Function, shared Logic App workflow, local custom code, APIM API, SQL object, Integration Account map, other) |
| title / id | Name of the asset as it is deployed (e.g. function app + function name) |
| environments | Resource name per environment (Dev / QA / Stage / Prod / DR) |
| invocation | How is it called? (HTTP endpoint + method, child workflow, InvokeFunction, queue) and which app setting holds the endpoint |
| invocation.authentication | Authentication (managed identity, function key, subscription key, basic, OAuth) and the Key Vault secret NAMES (no values) |
| invocation.request / response | Request (content type, body, headers) and response (status codes, body); what failures are retryable |
| owner + evidence.reference | Owning team and where it is documented (repo path, wiki, work item) |

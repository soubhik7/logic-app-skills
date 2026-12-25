<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config) - tests and anti-patterns

## Test scenarios

| id | scenario | expected |
|---|---|---|
| APIMA-T1 | Swagger operationIds vs APIM_Operations.json vs Policies folder | same set, no extra and no missing |
| APIMA-T2 | scan for sig=, Ocp-Apim-Subscription-Key values, tenant GUIDs and https URLs in policies | none (only {{named values}}) |
| APIMA-T3 | call through APIM without token / wrong scope / valid | 401 / 401 / backend response (traceability-and-testing) |

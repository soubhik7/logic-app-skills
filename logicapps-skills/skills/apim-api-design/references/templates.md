<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config) - templates

## APIM-T-swagger - Swagger 2.0 skeleton (one file per environment, only host differs)

```json
{
  "swagger": "2.0",
  "info": { "title": "<ShortAssetName>", "version": "1.0", "description": "<from LLD>" },
  "host": "<APIM host for the environment>",
  "basePath": "/<ShortAssetName>",
  "schemes": [ "https" ],
  "securityDefinitions": {
    "apiKeyHeader": { "type": "apiKey", "name": "Ocp-Apim-Subscription-Key", "in": "header" },
    "apiKeyQuery": { "type": "apiKey", "name": "subscription-key", "in": "query" }
  },
  "security": [ { "apiKeyHeader": [] }, { "apiKeyQuery": [] } ],
  "paths": {
    "/<path>": {
      "<verb>": {
        "operationId": "<operationId>",
        "summary": "<from LLD>",
        "consumes": [ "application/json" ], "produces": [ "application/json" ],
        "parameters": [ { "name": "<query or body parameter>", "in": "<query|body>", "required": true, "type": "string" } ],
        "responses": { "200": { "description": "OK" }, "400": { "description": "Bad request" }, "401": { "description": "Unauthorized" }, "500": { "description": "Server error" } }
      }
    }
  }
}
```

## APIM-T-operations - APIM_Operations.json and APIM_Config.json per environment

```json
APIM_Config.json:
[ { "path": "./src/APIM/Swagger/<ENV>/", "products": [] } ]
APIM_Operations.json:
{
  "APIName": "<ShortAssetName>",
  "SubscriptionRequired": true,
  "commonPolicyFile": "commonPolicyFile.xml",
  "operations": [ { "operationId": "<operationId>", "policyFile": "<operationId>.xml" } ],
  "NamedValues": [
    { "name": "<ShortAssetName>-AIS-BTP-BaseURL", "keyvaultflag": "N", "value": "<TODO:value from LLD>" },
    { "name": "<wf-folder>-sig", "keyvaultflag": "Y", "value": "<Key Vault secret NAME>" }
  ]
}
```

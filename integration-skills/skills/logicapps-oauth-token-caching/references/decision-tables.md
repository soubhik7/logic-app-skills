<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# OAuth2 Token Acquisition & Caching - decision tables

## OAU-DT-mechanism - Choose the mechanism

| backendAuth | use |
|---|---|
| Azure AD / Entra protected API | Http authentication ActiveDirectoryOAuth or managed identity - no custom token code |
| Okta, SAP IAS/XSUAA/BTP, other OAuth2 client-credentials | token child workflow (wf-token-caching) |
| APIM fronts the backend and injects/validates the token | let APIM do it (validate-jwt, authentication-managed-identity, named-value credentials); Logic App calls APIM with a subscription key |
| User-delegated (principal propagation) | pass the incoming Authorization through APIM; do not cache across users; confirm the design needs it |

## OAU-DT-cache - Cache store options (record as ADR)

| store | notes |
|---|---|
| Azure Table / Blob (built-in, managed identity) | simple, durable; race on refresh harmless (two valid tokens) |
| Azure Cache for Redis | fastest, extra infra |
| APIM cache (cache-lookup-value / cache-store-value) | best if APIM already fronts the call |
| Workflow app setting / variable | NOT valid - variables don't persist, settings can't be written at runtime |

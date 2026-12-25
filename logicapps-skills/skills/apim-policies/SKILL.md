---
name: apim-policies
description: "Reusable Azure API Management policy XML for an API that fronts a Logic App Standard HTTP Request trigger: API-level size and rate limits, per-operation query or JSON-body guards, validate-jwt with scope check, set-backend-service plus rewrite-uri to the trigger invoke URL with the SAS sig in a named value, stripping the consumer token, and sanitised error responses. Use when writing or reviewing any APIM policy file for an AIS integration; the API files themselves (Swagger, operations, named values) are built by apim-api-design."
metadata:
  title: "APIM Policy Library (inbound guards, JWT/scope, rate limit, rewrite to Logic App trigger)"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "apim"
  legacy-name: "logicapp-apim-policies"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# APIM Policy Library (inbound guards, JWT/scope, rate limit, rewrite to Logic App trigger)

Policy anatomy (APIM-DT-order) + XML templates (common, JWT+scope, query guard, body guard, rewrite to trigger, on-error). Every tenant, audience, scope, backend URL and sig is a {{named value}}; no literal secrets.

## When to use

- Writing the API-level or per-operation policy XML for an APIM API in front of a Logic App
- Reviewing an APIM policy for missing validation, token forwarding or hard-coded values
- Called from apim-api-design while building artifact:apim-api

## Not for

- Swagger, APIM_Operations.json, named-value lists and pipeline config: apim-api-design
- The Logic App workflow behind the API: logicapps-http-api / logicapps-sync-proxy
- Outbound OAuth token caching from a workflow to a backend: logicapps-oauth-token-caching

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Inputs

- LLD operations: verb, path, query parameters or body contract, success and error codes
- LLD authentication section: consumer IdP, audience, scopes (names of named values, never values)
- Workflow folder name and the exact trigger name from workflow.json
- LLD NFRs: maximum payload size, rate limit

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **APIMP-01** `mustNot` - Put a literal tenant id, audience, issuer, scope, backend URL, trigger sig, subscription key or password in a policy file. Everything environment specific is a {{named value}}; the sig and any secret named value is backed by Key Vault.
  - Why: Policies are committed and promoted across environments; a literal leaks a secret or breaks promotion
- **APIMP-02** `must` - Delete the inbound Authorization header (APIM-T-rewrite) before the request reaches the Logic App.
  - Why: The Logic App must never see the consumer's token
- **APIMP-03** `must` - Order the inbound section as in APIM-DT-order: base, request guard, validate-jwt, scope check, backend, rewrite, delete Authorization.
- **APIMP-04** `must` - The <TriggerName> in rewrite-uri equals the trigger name in the workflow.json the API calls (case sensitive); one operation maps to one workflow.
- **APIMP-05** `must` - Guards and failures return JSON with a status code from the LLD error matrix (400, 401, 413, 415, 429, 502). Never echo the backend body, the token, the sig or a stack trace.
- **APIMP-06** `must` - Every {{name}} used in a policy exists in the APIM_Operations.json NamedValues list of every environment (checked by apim-api-design step 6).
- **APIMP-07** `should` - Require signed tokens (require-signed-tokens true) and an expiration time; use the same issuer value for openid-config, issuer and audience checks per consumer.
- **APIMP-08** `should` - Take size and rate defaults from the LLD volumetrics (section Volumetric Data); when absent use the template defaults and list them as ASSUMED-DEFAULT.
- **APIMP-09** `should` - Keep the policy XML well formed: &lt; &gt; &amp; &quot; escapes inside C# expressions; comments are not preserved by APIM.
- **APIMP-10** `info` - Schema validation of the body is done by the Logic App request trigger schema by default; add validate-content in APIM only if the LLD requires rejection at the edge.

## Contract (capability routing)

- Provides: `pattern:apim-policy`
- Modes: create

## Checklist

- [ ] **APIMP-CL-1** Inbound order follows APIM-DT-order
- [ ] **APIMP-CL-2** No literal secret, tenant, scope or URL in any policy
- [ ] **APIMP-CL-3** Trigger name in rewrite-uri matches workflow.json
- [ ] **APIMP-CL-4** All named values exist per environment; XML well formed

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - APIM-DT-order Inbound policy order (operation scope); APIM-DT-guard Which guard for which operation
- [references/templates.md](references/templates.md) - APIM-T-common API-level policy (commonPolicyFile.xml): size limit and rate limit; APIM-T-jwt-scope validate-jwt and scope check; APIM-T-body-guard Body guard for POST/PUT/PATCH with JSON; APIM-T-query-guard Query guard (condensed): required / optional / unexpected parameters, case-insensitive; APIM-T-rewrite Backend: Logic App trigger invoke URL; APIM-T-on-error on-error: sanitised response (no backend detail)
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Related skills

`apim-api-design`, `logicapps-http-api`, `logicapps-sync-proxy`, `quality-security-review`, `logicapps-settings-connections`, `platform-cicd-deployment`

## Next

`apim-api-design`, `quality-security-review`

Machine-readable rules: `assets/rules.json`.

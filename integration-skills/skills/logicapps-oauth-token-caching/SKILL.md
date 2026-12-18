---
name: logicapps-oauth-token-caching
description: "Calling OAuth2-protected APIs (SAP BTP / SAP Cloud Identity Service, Okta, Azure AD, custom IdPs) from Logic Apps Standard - client-credentials token request, a reusable token-caching child workflow (wf-token-caching) with expiry handling, where to cache (Azure Table/Blob/Redis/APIM cache), secrets in Key Vault, principal propagation notes, 401 refresh-and-retry, and when to use built-in Azure AD OAuth auth instead. Use whenever a design shows OAuth2.0 / token / identity-service arrows or a token-caching module."
metadata:
  title: "OAuth2 Token Acquisition & Caching"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-oauth-token-caching"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# OAuth2 Token Acquisition & Caching

Calling OAuth2-protected APIs (SAP BTP / IAS, Okta, Entra, custom IdPs): client-credentials token request, reusable token-caching child workflow (wf-token-caching), cache stores, Key Vault secrets, principal propagation, 401 refresh-and-retry, and when to use built-in auth instead.

## When to use

- A design shows OAuth2.0 / token / identity-service arrows or a token-caching module

## Load first

Read these skills before this one: `standards-project`, `quality-security-review`, `design-decomposition`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **OAU-01** `mustNot` - Fetch a new token per message at volume (IdPs throttle; latency).
- **OAU-02** `must` - Fetch the token once per run (once per batch for batch triggers), not per item.
- **OAU-03** `must` - On 401 from the backend: call the token workflow with forceRefresh true and retry once; a second 401 is non-recoverable.
- **OAU-04** `must` - Settings per env: <Idp>-TokenUrl, <Idp>-ClientId, <Idp>-ClientSecret (KV), <Idp>-Scope, TokenCacheStore, TokenSafetyMarginSeconds.
- **OAU-05** `must` - Encrypt the cache at rest, restrict RBAC to the Logic App identity, never log the token.

## Procedure

contract. **Child contract: Request trigger; input {audience: <cache key naming an IdP profile>} (+ forceRefresh); output Response 200 {accessToken, expiresOn}; secureData on inputs/outputs**
1. **Read the cache entry for the key**
2. **If expiresOn > utcNow + safety margin (e.g. 120 s) -> return it**
3. **Else Http POST token endpoint (form-urlencoded grant_type=client_credentials&scope=...), client id/secret from Key Vault settings (Basic header or body); retry fixed 3x for 5xx/429, none for 4xx (4xx = misconfig, non-recoverable, alert)**
4. **expiresOn = addSeconds(utcNow(), int(body()?['expires_in'])); upsert cache; return the token**
catch. **Catch: log Error (no token values), Response 502 with a generic body, Terminate Failed**

## Contract (capability routing)

- Provides: `pattern:oauth-token-cache`
- Modes: create

## Checklist

- [ ] **OAU-CL-1** Design Brief: IdP and flow, token endpoint, scopes/audience, client registration owner, secret rotation owner, cache store, expiry margin, IdP outage behaviour, who provisions Key Vault secrets and APIM named values
- [ ] **OAU-CL-2** secureData on token-carrying actions
- [ ] **OAU-CL-3** Tests OAU-T1..T5 present

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - OAU-DT-mechanism Choose the mechanism; OAU-DT-cache Cache store options (record as ADR)
- [references/examples.md](references/examples.md) - OAU-EX-caller Caller side
- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.oauth.tokenCaching`, `action.workflow`, `action.http`, `setting.secureData`, `appsetting.tokenFamily`.

## Related skills

`logicapps-sync-proxy`, `logicapps-actions-builtin`, `logicapps-catalog`

## Next

`logicapps-sync-proxy`

Machine-readable rules: `assets/rules.json`.

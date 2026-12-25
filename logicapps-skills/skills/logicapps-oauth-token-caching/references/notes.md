<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# OAuth2 Token Acquisition & Caching - notes

## Token child workflow (`wf-token-caching`)

- Input: `{ "audience": "<cache key e.g. okta-magento>" }` (key names a configured IdP profile, never secrets).

- Output (`Response 200`): `{ "accessToken": "...", "expiresOn": "<utc iso>" }` - mark action inputs/outputs `secureData` so tokens don't appear in run history.

3. Else `Http POST` token endpoint, `application/x-www-form-urlencoded`: `grant_type=client_credentials&scope=...`, client id/secret from Key Vault app settings (`@appsetting()` KV refs) via Basic auth header or body; retry policy fixed 3x for 5xx/429, none for 4xx (4xx = misconfig -> non-recoverable, alert).

4. Compute `expiresOn = addSeconds(utcNow(), int(body('...')?['expires_in']))`, upsert cache, return token.

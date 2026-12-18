<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# OAuth2 Token Acquisition & Caching - tests and anti-patterns

## Test scenarios

| id | scenario | expected |
|---|---|---|
| OAU-T1 | cache hit / miss / expired / near-expiry |  |
| OAU-T2 | IdP 5xx/429 | retry |
| OAU-T3 | IdP 401/invalid client | non-recoverable, alert |
| OAU-T4 | backend 401 | refresh once |
| OAU-T5 | token in logs/run history | never present |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM Policy Library (inbound guards, JWT/scope, rate limit, rewrite to Logic App trigger) - tests and anti-patterns

## Test scenarios

| id | scenario | expected |
|---|---|---|
| APIMP-T1 | no Authorization header / expired token | 401 The token is invalid |
| APIMP-T2 | valid token without the required scope | 401 The Scope is invalid |
| APIMP-T3 | body larger than the size limit | 413 from the API-level policy |
| APIMP-T4 | unexpected query parameter / wrong Content-Type / empty body | 400 / 415 / 400 with errors array |
| APIMP-T5 | valid call | Logic App receives no Authorization header and the response comes back unchanged |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Sync API Proxy Workflow (APIM -> Logic App -> backend -> response) - tests and anti-patterns

## Test scenarios

| id | scenario | expected |
|---|---|---|
| PRX-T1 | valid request | mapped response |
| PRX-T2 | invalid body | 400 |
| PRX-T3 | backend 404 / 4xx / 5xx / timeout | per mapping table |
| PRX-T4 | token refresh path | one retry |
| PRX-T5 | missing correlation header | generated id echoed |
| PRX-T6 | large item count / contract check | response matches the edge schema |

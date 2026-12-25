<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Code Review (Logic Apps) - decision tables

## CR-DT-severity - Severity

| severity | examples |
|---|---|
| Blocker | lost/duplicated/unsettled messages, secret in repo, hard-coded env value, missing Try/Catch, broken runAfter, setting missing in an env, anonymous inbound endpoint, Catch that never handles failure |
| Major | no retry policy, unhandled null, missing branch, no test for an error path, PII in logs, SQL string interpolation |
| Minor | naming, formatting, description clarity |
| Nit | preference |

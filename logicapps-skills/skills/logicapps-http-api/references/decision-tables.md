<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# HTTP-triggered API / orchestrator workflows - decision tables

## HTTP-DT-status - Status-code convention

| code | meaning |
|---|---|
| 200 | ok |
| 202 | accepted async |
| 400 | bad operation/input |
| 422 | valid request, nothing to process |
| 500 | unexpected (Catch) |
| 502 | partial failure of downstream/children |

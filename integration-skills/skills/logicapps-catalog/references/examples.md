<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skills catalog (JSON) - examples

## CAT-EX-ps - PowerShell lookup

Source: skill:logicapps-catalog

```powershell
$all = Get-ChildItem '.github/skills/logicapps-catalog/assets/catalog/*.json' | ForEach-Object { (Get-Content $_ -Raw | ConvertFrom-Json).entries }
$all | Where-Object id -eq 'op.azureCosmosDB.QueryDocuments' | ConvertTo-Json -Depth 20
```

## CAT-EX-jq - jq lookup

Source: skill:logicapps-catalog

```bash
jq '.entries[] | select(.id=="action.http") | .codeView' .github/skills/logicapps-catalog/assets/catalog/actions.json
```

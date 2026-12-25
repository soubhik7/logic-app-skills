<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Azure Function App (isolated .NET) called from a Logic App - decision tables

## FA-DT-choice - Function App or local custom function

| situation | choice |
|---|---|
| Only this Logic App uses the code and it is small | Local custom function (logicapps-transform-custom-code) |
| Two or more integrations/Logic Apps call it | Function App |
| Needs its own scaling, network isolation, identity or release cadence | Function App |
| CPU/memory heavy or long running (beyond workflow action limits) | Function App |
| An existing approved Function App already provides it | Reuse (standards-shared-assets reuseAsset); do not build |

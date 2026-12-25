<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App Project Standards (Mars EDI / AIS + StarterKit) - templates

## STD-T-skeletonA - workflow.json skeleton (Profile A) - catalog standard.skeleton.profileA

```json
{
  "definition": {
    "$schema": "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
    "contentVersion": "1.0.0.0",
    "actions": {
      "Initialize_variables": { "type": "InitializeVariable", "inputs": { "variables": [] }, "runAfter": {} },
      "Try":   { "type": "Scope", "actions": {}, "runAfter": { "Initialize_variables": ["SUCCEEDED"] } },
      "Catch": { "type": "Scope", "actions": {}, "runAfter": { "Try": ["FAILED", "TIMEDOUT"] } }
    },
    "outputs": {},
    "triggers": {}
  },
  "kind": "stateful"
}
```

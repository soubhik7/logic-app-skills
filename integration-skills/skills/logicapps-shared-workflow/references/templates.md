<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Shared child workflow artifact (build once, register, call from many) - templates

## SW-T-callstep - Caller step

```json
{ "id": "<S>", "name": "Call_<Purpose>_Workflow", "kind": "workflow",
  "inputs": { "workflowId": "wf-<Name>", "body": { "<contractField>": "@<expression>" } } }
```

## SW-T-contract - Contract record

```text
Workflow: wf-<Name>   Purpose: <one sentence>
Inputs: <field: type, required>   Outputs: <field: type>   Errors: <status + body>
Secure data: <inputs/outputs yes/no>   Callers: <wf list>
```

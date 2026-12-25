<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Custom Code Transforms - examples

## CODE-EX-invoke - InvokeFunction (verified)

Source: B:wf-ado-ppt-generator#Generate_ADO_status_PPTX

```json
{
  "Generate_ADO_status_PPTX": {
    "type": "InvokeFunction",
    "inputs": {
      "functionName": "GenerateAdoStatusPptFunction",
      "parameters": {
        "specJson": "@string(triggerBody())",
        "existingPptxBase64": "<base64 of the existing deck or ''>"
      },
      "retryPolicy": {
        "type": "none"
      }
    },
    "runAfter": {}
  }
}
```

## CODE-EX-function - Function signature (custom-code worker, Microsoft.Azure.Workflows.Webjobs.Sdk 1.3.0)

Source: B:functions/Functions/GenerateAdoStatusPptFunction.cs

```csharp
public class GenerateAdoStatusPptFunction
{
    private readonly ILogger<GenerateAdoStatusPptFunction> _logger = NullLogger<GenerateAdoStatusPptFunction>.Instance;
    [Function("GenerateAdoStatusPptFunction")]
    public IDictionary<string, object> Run([WorkflowActionTrigger] string specJson, string existingPptxBase64) { /* pure logic */ }
}
```

## CODE-EX-js - Inline JavaScript body

Source: skill:logicapps-transform-custom-code

```javascript
var order = workflowContext.actions.Parse_Order.outputs.body;
var trigger = workflowContext.trigger.outputs.body;
var lines = (order.lines || []).map(function (l) { return { sku: String(l.sku).trim().toUpperCase(), qty: Number(l.qty) || 0 }; });
return { lines: lines, count: lines.length };
```

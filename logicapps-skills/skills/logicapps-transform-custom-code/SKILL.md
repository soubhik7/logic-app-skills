---
name: logicapps-transform-custom-code
description: "Code-based transformation options for Logic Apps Standard - Inline Code (JavaScript) action, C# script (.csx) action, local custom .NET functions called from a workflow (InvokeFunction), and external Azure Functions - with decision rules, workflow.json shapes, project layout, input/output contracts, error handling, testing, and limits. Use when expressions, Select, Liquid or XSLT cannot express the logic (regex, crypto, binary/Excel/zip, complex parsing, heavy calculation, reusable libraries). Covers diagnostics without ILogger, no payload/PII logging from code, and action names that keep bad-data failures non-recoverable."
metadata:
  title: "Custom Code Transforms"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transform-custom-code"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Custom Code Transforms

Code-based transformation options: Inline JavaScript, C# script (.csx), local custom .NET functions (InvokeFunction, verified in the StarterKit app) and external Azure Functions - decision rules, workflow.json shapes, project layout, contracts, error handling, testing and limits. Code is the last resort.

## When to use

- Expressions, Select, Liquid or XSLT cannot express the logic (regex, crypto, binary/Excel/zip/PPTX, complex parsing, heavy calculation, reusable libraries)

## Load first

Read these skills before this one: `standards-project`, `logicapps-transforms`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CODE-01** `must` - Code is the last resort: record why Select/Liquid/XSLT were not enough as an ADR (with the date docs were checked).
- **CODE-02** `must` - Local function attribute is [Function("<Name>")] (not [FunctionName]); the first parameter carries [WorkflowActionTrigger]; return a dictionary/simple types; parameters primitives (objects as string(...), binaries as base64).
- **CODE-03** `must` - The per-invocation DI container (SDK 1.3.0) does not inject ILogger: use NullLogger and return diagnostics in the result.
- **CODE-04** `must` - Local run settings: FUNCTIONS_WORKER_RUNTIME=dotnet, FUNCTIONS_INPROC_NET8_ENABLED=1, AzureWebJobsFeatureFlags=EnableMultiLanguageWorker, APP_KIND=workflowApp; CI builds the functions project before packaging.
- **CODE-05** `must` - Contract: explicit inputs, one JSON output with a stable shape documented in the Design Brief.
- **CODE-06** `mustNot` - Do side effects (network, state) in transform code; side effects belong to connector actions.
- **CODE-07** `mustNot` - Log payloads/PII from code; return errors as exceptions with short messages, no data.
- **CODE-08** `must` - Idempotent and deterministic (inject utcNow() from the workflow; instantiate stateful helpers per call).
- **CODE-09** `should` - Name the action with Transform/Validate/Parse so bad-data failures are non-recoverable; mark transient failures that should dead-letter.
- **CODE-10** `must` - Unit tests with the mapping-spec fixtures (JS: node/jest or asserts; .NET: xUnit - none exists in the StarterKit functions project yet); CI runs them; state if not run.
- **CODE-11** `must` - Azure Function: managed identity or function key in Key Vault; set a timeout; 4xx non-recoverable, 5xx recoverable.
- **CODE-12** `info` - Inline JS/C#: pure functions on the provided context, no network/file access, no secrets, short execution time, limited code size - verify limits.

## Contract (capability routing)

- Provides: `artifact:custom-code-function`, `transform:custom-code`
- Modes: create
- Produces: `functions/`

## Checklist

- [ ] **CODE-CL-1** Why not Select/Liquid/XSLT? (written)
- [ ] **CODE-CL-2** Runtime/size within limits; no secrets in code
- [ ] **CODE-CL-3** Test fixtures cover normal/edge/invalid
- [ ] **CODE-CL-4** Ownership & deployment path defined

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CODE-DT-options Options
- [references/examples.md](references/examples.md) - CODE-EX-invoke InvokeFunction (verified); CODE-EX-function Function signature (custom-code worker, Microsoft.Azure.Workflows.Webjobs.Sdk 1.3.0); CODE-EX-js Inline JavaScript body
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.invokeFunction`, `action.javaScriptCode`, `action.cSharpScriptCode`, `action.function`, `config.functionsProject`, `config.localSettings`, `expr.pattern.passObjectToCode`, `finding.F-023`.

## Related skills

`platform-cicd-deployment`, `quality-security-review`, `logicapps-ado-connector`, `logicapps-catalog`

## Next

`platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

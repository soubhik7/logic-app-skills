---
name: logicapps-actions-builtin
description: "Reference with copy-ready JSON for every built-in (non-connector) Logic App action used in this project - InitializeVariable, SetVariable, Increment/Decrement/AppendToString/AppendToArray variable, Compose, Http (retry policy, chunking, URL and subscription key from app settings, managed identity authentication for Entra-protected APIs), ParseJson (schema failures are bad-request class), Response, Terminate, Scope, Wait, Select/Query/Join/Table, Xslt, Function/Workflow calls - plus the project's action key order (type, inputs, runAfter, runtimeConfiguration) and naming. Use when adding or editing any built-in action, an HTTP call, a variable or a JSON parse step."
metadata:
  title: "Built-in Actions (copy-paste catalogue)"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-builtin-actions"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Built-in Actions (copy-paste catalogue)

Copy-ready JSON for every built-in (non-connector) action: variables, Compose, Http (retry/chunking), ParseJson, Response, Terminate, Scope, Wait, data operations, Xslt/Liquid pointers, Workflow / Function / InvokeFunction calls. Full designer-tab entries: catalog actions.json and actions-advanced.json.

## When to use

- Adding or editing any built-in action

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **BIA-01** `must` - Key order: type, inputs, runAfter, runtimeConfiguration.
- **BIA-02** `must` - InitializeVariable top level only; one action may declare many variables; types string | integer | float | boolean | object | array.
- **BIA-03** `info` - Object variable values are JSON objects with "@{...}" leaves; read with variables('X').field or variables('X')?['field'].
- **BIA-04** `info` - Compose holds intermediate values; inputs 'Terminator' is the swallow-logger-failure marker (Handle_Logger_Function_Error-*); read with outputs('Compose_X'). _(profile A)_
- **BIA-05** `must` - Http: URL & key from appsetting (subscription key = Key Vault ref), never literal; explicit retryPolicy (business fixed/3/PT10S, logger none; Profile B decision per action); Chunked for large bodies and logger calls.
- **BIA-06** `info` - Any non-2xx fails the Http action -> Catch; add manual status checks only for accepted business outcomes (runAfter SUCCEEDED+FAILED + condition on statusCode).
- **BIA-07** `should` - Entra-protected targets: authentication {type: ManagedServiceIdentity, audience} instead of custom token code.
- **BIA-08** `must` - ParseJson: schema failure = BadRequest-class; keep schemas loose when upstream is unreliable and validate with a Condition; OData keys escaped @@; nullable ["string","null"]; required only for never-null fields.
- **BIA-09** `must` - Response (HTTP trigger workflows only): one in Try (success) and one in Catch (4xx/5xx); Response with only statusCode is acceptable for fire-and-forget workers.
- **BIA-10** `must` - Terminate: runStatus Failed in Catch; last action in its path; runError.code status-like, message may be a JSON string (errorDetails).
- **BIA-11** `info` - result('Try') returns the status array of direct children only.
- **BIA-12** `must` - Workflow (child) action: host.workflow.id = child FOLDER name; body optional; child uses a Request trigger + Response; read outputs('Call')?['statusCode'] and body('Call').
- **BIA-13** `should` - Prefer APIM Http calls for shared platform services (logger, smart router).
- **BIA-14** `info` - Wait is used as a start-delay on parallel branches (P14) or inside Until polling.

## Contract (capability routing)

- Provides: `connector:http`
- Modes: create

## Checklist

- [ ] **BIA-CL-1** Variable declared once at top, typed correctly
- [ ] **BIA-CL-2** Http: appsetting URL/key, retryPolicy, Chunked
- [ ] **BIA-CL-3** No action name reused
- [ ] **BIA-CL-4** Every referenced action name in body('X')/outputs('X') exists (validator checks)

## References

Open only the file you need:

- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.*`, `setting.*`.

## Related skills

`logicapps-loops`, `logicapps-transforms`, `logicapps-error-handling`, `design-decomposition`, `logicapps-transform-custom-code`, `logicapps-catalog`

## Next

`logicapps-actions-connector`, `logicapps-error-handling`

Machine-readable rules: `assets/rules.json`.

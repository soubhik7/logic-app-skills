---
name: logicapps-http-api
description: "Patterns for HTTP-triggered (Request/Response) Logic Apps Standard workflows as used in the StarterKit automation layer - Scope-Try/Scope-Catch with a Response on every path (Catch body carries the runId; external callers get a generic message), query-parameter operations, stored-procedure-backed read APIs, APIM fronting (JWT, pinned operation, hidden callback signature), orchestrator workflows that call child workflows, branch on the child's statusCode and aggregate keyed per-item errors into a 200/502 result, caller-facing status codes, and -v2 versioning of breaking changes. Use when a workflow is triggered by an HTTP request (API, child workflow, orchestrator) rather than a queue."
metadata:
  title: "HTTP-triggered API / orchestrator workflows"
  status: "proposed"
  since: "1.2.0"
  phase: "build"
  source-phase: "build"
  profiles: "B"
  group: "logicapps"
  legacy-name: "logicapp-http-api-workflows"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# HTTP-triggered API / orchestrator workflows

Patterns for HTTP-triggered workflows in the StarterKit automation layer: Scope-Try/Scope-Catch with a Response on every path, query-parameter operations, stored-procedure-backed read APIs, APIM fronting, orchestrators that call child workflows and aggregate per-item errors into 200/502, status-code convention.

## When to use

- A workflow is triggered by an HTTP request (API, child workflow, orchestrator) rather than a queue

## Load first

Read these skills before this one: `standards-project`, `logicapps-triggers`, `logicapps-error-handling`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **HTTP-01** `must` - Top-level scopes literally Scope-Try / Scope-Catch (validator accepts Try/Catch too). wf-ado-ppt-generator uses a top-level Response_-_Error instead of a Catch scope - acceptable for a pure HTTP worker, keep it on [FAILED, TIMEDOUT].
- **HTTP-02** `must` - Trigger When_an_HTTP_request_is_received (Request/Http); child/orchestrator inputs carry a JSON schema with required; the public read API reads triggerOutputs()?['queries'].
- **HTTP-03** `must` - Every path (success, validation 4xx, Catch 5xx) returns a Response; a missing Response leaves the caller hanging until the ~230 s gateway limit.
- **HTTP-04** `must` - Catch listens to [FAILED, TIMEDOUT] (four ADO workflows list only FAILED).
- **HTTP-05** `must` - Catch body always has runId = @workflow()?['run']?['name']; external callers get only a generic message + runId; result('Scope-Try') only between internal workflows.
- **HTTP-06** `must` - Never expose the callback URL; the sig lives only in an APIM named value (Key Vault) and rotates with the trigger key.
- **HTTP-07** `must` - Parallel appends to shared arrays are tolerated only when entries are keyed (index) and looked up later with Query; otherwise repetitions 1 (atomicity UNVERIFIED).
- **HTTP-08** `must` - Build derived objects with chained Compose + setProperty (each step conditional on the optional input) instead of many variables.
- **HTTP-09** `must` - Children reply with the same status codes so the parent can branch on statusCode.
- **HTTP-10** `must` - Report gaps vs mandatory rules: no logger/Datadog calls exist; Foreach sources not coalesced; LeanIX Catch never responds.
- **HTTP-11** `must` - Versioning (company standard): only HTTP-triggered workflows are versioned. A breaking contract change creates a new workflow with the suffix -v2, -v3 ... (v1 has no suffix) next to the old one; callers move over and the old version is retired by decision. Non-breaking changes stay in the same workflow.

## Procedure

skeleton. **[Initialize_* variables] -> Scope-Try (business, ends in a success Response) -> Scope-Catch runAfter Scope-Try [FAILED, TIMEDOUT] -> Response 500 {error, runId}**
read-api. **Query-parameter operation whitelist (delimiter-wrapped contains) -> else Response 400 naming allowed values**
sp-response. **executeStoredProcedure -> Compose_result_sets (coalesce resultSets/ResultSets/body) -> Compose_row (first row, unwrap one nested array level) -> Response statusCode int(coalesce(row.status_code, 500)), body json(coalesce(row.body, '{"error":...}'))**
apim. **Front with APIM: validate-jwt, delete inbound Authorization, set-backend-service, rewrite-uri to the trigger invoke path, set api-version/sp/sv/sig (Key Vault named value), delete caller op, outbound delete x-ms-workflow-* headers; deploy with apim/deploy-dev.ps1**
orchestrator. **Normalise scalar-or-array inputs -> zip lists with Select over range() -> Phase A Foreach (repetitions 5) with Scope_<unit> + child calls tolerant of failure + status checks + errors array + unexpected-error sibling -> Phase B Foreach (repetitions 1) for side effects that must not race -> If length(errors)=0 Response 200 {results} else Response 502 {error, results, errors}**

## Contract (capability routing)

- Provides: `pattern:http-api`
- Modes: create

## Checklist

- [ ] **HTTP-CL-1** Response on success, validation and Catch paths; Catch on [FAILED, TIMEDOUT]
- [ ] **HTTP-CL-2** Caller-facing error body free of internals; runId present
- [ ] **HTTP-CL-3** Callback URL/sig only in APIM named values (Key Vault)
- [ ] **HTTP-CL-4** Orchestrator aggregates per-item errors; 502 on partial failure
- [ ] **HTTP-CL-5** Child contract (schema, status codes) documented
- [ ] **HTTP-CL-6** Breaking change = new -vN workflow, old one kept until retired (HTTP-11)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - HTTP-DT-status Status-code convention
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `trigger.request`, `action.response`, `action.workflow`, `pattern.errorHandling.httpProfile`, `pattern.P16`, `pattern.P17`, `pattern.apimFrontedReadApi`, `pattern.statusCodes`, `cond.pattern.valueInSet`, `cond.pattern.childWorkflowSucceeded`, `expr.pattern.scalarOrArray`, `expr.pattern.setPropertyChain`, `config.apimNamedValues`, `op.sql.executeStoredProcedure`, `finding.F-003`, `finding.F-004`, `finding.F-005`, `finding.F-015`, `finding.F-016`, `finding.F-021`, `finding.F-024`.

## Related skills

`design-decomposition`, `logicapps-sync-proxy`, `quality-security-review`, `logicapps-ado-connector`, `logicapps-catalog`

## Next

`logicapps-ado-connector`, `quality-security-review`

Machine-readable rules: `assets/rules.json`.

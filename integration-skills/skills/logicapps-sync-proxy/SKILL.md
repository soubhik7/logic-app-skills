---
name: logicapps-sync-proxy
description: "Synchronous API-facade workflows in Logic Apps Standard - an edge API (via APIM) is received by an HTTP Request trigger with a JSON schema, mapped (Liquid/XSLT) to a backend contract (e.g. SAP S/4 or BTP system layer, Magento), the backend is called with OAuth token, and the response is mapped back and returned with correct HTTP status. Covers request validation, whitelisted header and correlation passthrough, timeouts, error-to-status mapping, secure data, the logging points and why sync flows hold no Service Bus peek-lock. Use for request/response integrations such as sales-order recalculation or material-availability lookups."
metadata:
  title: "Sync API Proxy Workflow (APIM -> Logic App -> backend -> response)"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-sync-api-proxy"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Sync API Proxy Workflow (APIM -> Logic App -> backend -> response)

Synchronous API-facade workflows: HTTP Request (via APIM), map (Liquid/XSLT) to a backend contract, call the backend with OAuth token, map the response back and return the right HTTP status.

## When to use

- Request/response integrations such as sales-order recalculation or material-availability lookups

## Load first

Read these skills before this one: `standards-project`, `logicapps-triggers`, `logicapps-transforms`, `logicapps-transform-liquid`, `logicapps-oauth-token-caching`, `logicapps-error-handling`, `standards-logging`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **PRX-01** `must` - Bound by the ~230 s Request timeout: keep it short; long work -> async (202 + queue).
- **PRX-02** `must` - Catch: log Error, Response with the mapped status and a sanitized body, then Terminate Failed; every path returns exactly one Response.
- **PRX-03** `mustNot` - Handle Service Bus locks in sync flows (no peek-lock).
- **PRX-04** `mustNot` - Echo backend error bodies or tokens to callers; keep them in redacted logs / secureData.
- **PRX-05** `must` - Pass through only whitelisted headers; propagate traceparent/correlation.
- **PRX-06** `should` - Honour Idempotency-Key for state-changing POSTs when the contract has one.
- **PRX-07** `should` - Page large responses upstream rather than returning MBs synchronously.
- **PRX-08** `must` - State in the HLD whether Request-trigger concurrency or an APIM rate-limit policy throttles callers.
- **PRX-09** `must` - One workflow per operation (wf-<Source>to<Target>-<Operation>); shared pieces (token, lookup) as child workflows.

## Procedure

1. **Request trigger with JSON schema (invalid -> 400 automatically); APIM validates subscription/JWT; Logic App access restricted to APIM**
2. **Set_SourceData/Set_LoggingData: business key + correlation id from triggerOutputs()['headers']['x-correlation-id'] (fallback guid()); logger Received**
3. **Optional lookup (Lookup API / SQL) for reference data used by the map**
4. **Transform_Request_Using_Liquid (edge -> backend contract), kind JsonToJson**
5. **Get_Access_Token (child workflow, once)**
6. **Call_Backend_Api Http: explicit timeout (e.g. PT25S, shorter than caller/APIM timeout); retry only idempotent calls (fixed 3x on 5xx/408/429); headers Authorization, correlation id, content type; URL from app setting**
7. **Switch on outputs('Call_Backend_Api')['statusCode']: 2xx -> map; 4xx -> mapped client error; 5xx/timeout -> 502/504**
8. **Transform_Response_Using_Liquid (backend -> edge contract)**
9. **Logger Delivered, then Response 200 with mapped body, Content-Type and echoed x-correlation-id**

## Contract (capability routing)

- Provides: `pattern:sync-api-facade`
- Modes: create

## Checklist

- [ ] **PRX-CL-1** Timeout below caller/APIM timeout
- [ ] **PRX-CL-2** Status mapping implemented per table
- [ ] **PRX-CL-3** No backend internals or tokens returned
- [ ] **PRX-CL-4** One Response per path

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - PRX-DT-status Error -> HTTP status mapping (Design Brief error matrix)
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.syncApiProxy`, `pattern.P13`, `trigger.request`, `action.response`, `action.liquid`, `setting.timeout`.

## Related skills

`logicapps-http-api`, `design-hld-architecture`, `quality-security-review`, `logicapps-catalog`

## Next

`quality-security-review`

Machine-readable rules: `assets/rules.json`.

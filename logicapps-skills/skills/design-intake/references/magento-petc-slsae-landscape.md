# Worked example: landscape diagram + narrative -> draft Design Brief inputs

Source: LLD landscape diagram (box `magento-petc-slssae-sys`) + description (Solace -> APIM -> Service Bus -> `wf-solace-mgnto-matl-pr` -> Magento). Shows how an agent should decompose it and what it must ask. Not an approved brief. Every row below is tagged with where it came from, as `governance-grounding` requires.

## 1. Inventory read from the diagram
| Item | Reading | Becomes |
|---|---|---|
| Logic App `logic-MgntoPetcSlsSys-<env>-<region>-<instance>` [LLD] | Logic App Standard resource | resource name pattern; per-env values from manifest or user |
| `wf-mgnto-btp-sales-order-recalc` [LLD] | red double arrow: Magento (via Okta, APIM `/recalculation`) <-> BTP S/4 system layer, OAuth2.0 | sync API-proxy workflow - `logicapps-sync-proxy` |
| `wf-btp-mgnto-matl-avail` [LLD] | blue double arrow: Magento `/itemstock` <-> BTP "Mapping" layer, OAuth2.0 | sync API-proxy workflow |
| `wf-solace-mgnto-matl-pr` [LLD] | green: Solace topic/queue -> RDP -> ASB publishing -> `sbq-mgntopetcslsys-matl` -> workflow -> Magento `/masterDataImport` | async batch queue workflow - `logicapps-triggers` 1b |
| `wf-token-caching` + "TknTlb" [LLD] | Token Caching Module | child workflow - `logicapps-oauth-token-caching` |
| `liquid-sales-order-map`, `liquid-matl-avail-map`, `liquid-matl-pr-map` [LLD] | Liquid maps | `Artifacts/Maps/*.liquid` - `logicapps-transform-liquid` (kind to be confirmed: JsonToText is the only kind verified in the repo) |
| `Lookup API` (REST) [LLD] | enrichment call used by sales-order flow (purple dotted) | Http lookup step (confirm which workflow, fields, auth) |
| `apim-marsis-<env>-<region>-<instance>` [LLD] | edge APIM for Magento <-> Logic App traffic | external; contract/policies owned by APIM team |
| Okta token | caller identity at the edge | APIM validates; not built here |
| SAP Cloud Identity Service | IdP for BTP/S4 OAuth2 | token source for `wf-token-caching` |
| `petc-s4petc-slssae-sys` BTP layer | system layer proxy to S/4 | external backend (base URL, scopes) |
| Solace, RDP, ASAPIO, MuleSoft DMQ utility | upstream publishing and reprocessing | external; document only |
| Datadog [LLD text] | error logging sink | `standards-logging-datadog` (replaces Common Logger by decision D5) |

## 2. Decisions taken from the narrative
- D1 Service Bus chosen for guaranteed delivery; queue `sbq-mgntopetcslsys-matl` (names verbatim) [LLD].
- D2 Trigger: SB peek-lock **batch**: concurrency 1, max batch 50 (settings `Matl-MaxBatchSize=50`, `Matl-DownstreamConcurrency=50`); 1200 msgs -> 24 batches of 50 [LLD]. The trigger parameter name for batch size is UNVERIFIED until a designer export confirms it.
- D3 Transformation: Liquid in the Logic App Maps artifact [LLD].
- D4 Delivery: HTTP POST to Magento endpoint, concurrency <= 50 [LLD].
- D5 Error logging: Datadog (not the Common Logger) - overrides the project default [LLD].
- D6 Reprocessing before TTL expiry via MuleSoft utility from DMQ to main queue (external) [LLD].
- D7 Solace -> APIM HTTP endpoint with Basic Auth -> Service Bus (APIM/queue provisioning, external) [LLD].

## 3. Questions the agent must ask (batched, with defaults)
1. Magento auth for `/masterDataImport` (OAuth/token/basic/API key)? Default: OAuth2 via `wf-token-caching` or APIM-managed credential.
2. Retry/failure policy per message: Magento 4xx -> complete + Datadog error (non-recoverable); 5xx/timeout -> dead-letter (feeds DMQ reprocessing)? Does the batch continue if some items fail? Default yes (item scopes).
3. Success logging: errors only (as narrative) or also Received/Delivered? Default errors only + batch summary.
4. Idempotency: can Magento accept the same material price twice? Default assume idempotent upsert.
5. Sync workflows: timeouts/SLA, maximum payload, status mapping, which operation calls the Lookup API and its fields/auth.
6. Token caching: cache store (Table/Blob/Redis/APIM), expiry margin, IdP client-credential owner; is principal propagation required for `/recalculation` (diagram shows "Principal Propagation")? Default client credentials.
7. Message schema and Liquid field mappings for the three maps (source samples + target schemas) - mapping spec per `design-mapping-spec`.
8. Queue properties (TTL, lock duration >= worst-case batch time, MaxDeliveryCount, DLQ on expiry), environments and DR behaviour, resource names/regions for `<env>/<region>/<instance>`.
9. Are the three workflows in the same Logic App (as the box suggests)? Default yes, one repo folder per workflow.
10. Please add the Service Bus batch trigger and any non-verified action in the designer once and share the generated JSON (grounding: designer export).

## 4. Draft workflow list for the Design Brief
| Workflow | Trigger | Pattern/skills | Maps | Key actions |
|---|---|---|---|---|
| wf-solace-mgnto-matl-pr | SB batch queue (runs 1, batch 50) | triggers 1b, loops (Foreach conc. 50), error-handling per item, logging-datadog | liquid-matl-pr-map | Get token (if needed) once per batch -> Foreach item: Transform (Liquid) -> Http Magento -> Complete / Dead-letter; Datadog on failure; batch summary |
| wf-mgnto-btp-sales-order-recalc | Request (via APIM) | sync-api-proxy, oauth-token-caching, transform-liquid | liquid-sales-order-map | validate -> lookup -> map -> token -> BTP call -> map -> Response |
| wf-btp-mgnto-matl-avail | Request (via APIM) | sync-api-proxy, oauth-token-caching | liquid-matl-avail-map | as above for `/itemstock` |
| wf-token-caching | Request (called by the above) | oauth-token-caching | - | cache lookup / Okta-or-IAS token call / cache write |
Note: the repo's folder pattern `wf-<Source>to<Target>-<Entity>` does not match the LLD names; the LLD names are used verbatim (decision recorded; validator warns on folder pattern only).

## 5. Out of Logic App scope (list in provisioning/dependencies)
APIM API + Basic Auth + queue registration; Solace topic/queue/RDP; MuleSoft DMQ reprocessing utility; Okta/IAS client registrations; BTP system-layer APIs; Datadog monitors/dashboards; Magento endpoints.

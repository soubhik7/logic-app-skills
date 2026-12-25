# Skill Change Proposal SP-20261029-asset-bai-lookup-i006345

| Field | Value |
|---|---|
| Type | REGISTRY-UPDATE (standards-shared-assets) |
| Status | DRAFT-UNVERIFIED |
| Raised by (agent/person) | I006345 readiness question Q5 (`wf-s4-1nav-intercompany-desadv`, `capability:enterprise-lookup`), evidence supplied by the user |
| Project / task context | `src/p2f/BAILookup.txt` - a Logic App workflow definition for the 6345 Solace -> BizTalk flow (the dead-letter text names it `wf-SendPOtoBiztalk`). It is reference-implementation evidence, not the LLD. |
| Affected skills / files | `standards-shared-assets/assets/assets.json` (entry `asset.bai-enterprise-lookup`, status `proposed`) |
| Required approver | `@your-org/skill-owners` (from `skills-ownership.json`) |
| Proposed version bump | patch |

## 1. Problem / gap
`asset.bai-enterprise-lookup` was registered from the I002659A intake with **assumed** names: `uriSetting: BAI-LookupBaseUrl`, secret `BAI-SubscriptionKey`, and `<TODO>` routes. `skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -Apply` will not change an entry that is already `proposed` ("KEEP ... change it through the owners"), so the corrections below need an owner decision.

## 2. Evidence (from `BAILookup.txt`)
Two distinct lookup calls are made, both HTTP GET with header `Ocp-Apim-Subscription-Key`:

| | BAI lookup tables | BizTalk routing codes |
|---|---|---|
| Action | `LookUP_Response_from_BAI_LookUp_Tables` | `Look_Up_Response_for_BizTalk_Routing_Codes_from_SQL_table` |
| Endpoint | **hard-coded** APIM host `apim-marsis-np-eu2-01` (a non-prod instance), route `/hipcfg/V1/lookups/asObject`; no app setting | app setting `SqlApiEndpoint` |
| Route / query | query `tables` = `<6345-tablename>,<6345-uomcode-tablename>` | `/lookup/<BizTalkRoutingCodes-V2>/values?key1=<source location>&key2=<soldToParty location>` |
| Key setting | `sqlapi_subscriptionKey` | `sqlapi_subscriptionKey` (same one) |
| Retry | none set | fixed, 5 x PT10S |
| Response use | whole body converted with `xml()` and passed to the XSLT as `SqlData`; table names also passed as XSLT parameters | `lookupValueResponse.values.VALUE_1` (backup routing code) and `VALUE_2` (region) |

Table-name settings used: `6345-tablename`, `6345-uomcode-tablename` (project-specific, I006345).

## 3. Proposed change to `asset.bai-enterprise-lookup`
- Add operation 1 (`GET /hipcfg/V1/lookups/asObject?tables=<csv>`) and operation 2 (`GET <SqlApiEndpoint>/lookup/<table>/values?key1&key2`) in place of the `<TODO>` path.
- Replace the assumed secret setting `BAI-SubscriptionKey` with the observed name `sqlapi_subscriptionKey`, or keep the standard name and map it, whichever the owners prefer.
- Operation 2 has the endpoint setting `SqlApiEndpoint`. Operation 1 has none in the reference, so keep `BAI-LookupBaseUrl` as the proposed new setting name (UNVERIFIED) until the owner confirms.
- Record the response shape for operation 2 (`lookupValueResponse.values.VALUE_1/VALUE_2`). The "not found" shape is still unknown.

## 4. Still unanswered (Q5 stays open)
- **Service owner:** not stated in the file. The route `hipcfg` suggests the HIP config service that the `ais-logicapp-workflow-pattern` skill refers to as "HIPConfig lookup", but that is a guess to confirm.
- **Endpoint per environment:** only the non-prod host appears; no Dev/QA/Stage/Prod/DR values.
- **"Not found" behaviour** (relevant to Q7) and **auth confirmation** (Q8: this file shows subscription key only).

## 5. Findings the build must not copy
- The BAI lookup host is a literal URL in the workflow. That breaks per-environment settings parity (it would call the non-prod APIM in Prod). The build needs an app setting.
- The routing-code header `RoutingCode` is a literal UAT value (`NAV_100090RCA_OUT_UAT_RNIM`). Same parity problem.

## 6. Risk / security
No secret values recorded; setting names only (SA-01). Evidence is a reference workflow, so every value above stays UNVERIFIED until an owner confirms it (SA-04).

## 7. Reviewer decision (owners fill)

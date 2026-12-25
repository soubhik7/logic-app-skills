<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Create a New Workflow (build orchestrator) - decision tables

## NEW-DT-templateA - Template: queue -> transform -> SFTP (copy wf-SolacetoMarsSFTP-BillingDocument and replace)

| replace | with |
|---|---|
| BillingDoc- setting prefix | <Entity>- |
| S4-Zoocent-BillingDocument.xslt | new map file |
| SALES_INVOICE_ | new doc-type prefix |
| SourceData fields | new business keys |
| Smart Router fields (sellerGln, billToGln) | new routing keys, or delete router + CheckIfReceiversExist and set PartnerSftpPath from an app setting |
| log markers & additionalProperties.* | entity-specific text |

## NEW-DT-variants - Template variants

| variant | shape |
|---|---|
| HTTP -> queue (A) | Request; Try = Parse JSON -> Logger -> SB sendMessage -> Response 202; Catch = Logger(Error) -> Response 400/500 -> Terminate |
| Scheduled poll (A) | Recurrence; Try = list -> Foreach (sequential) with per-item Scope; Catch standard (no SB lock) |
| Queue -> API (A) | replace SFTP with Http (retry 3x fixed); 4xx non-recoverable, 5xx recoverable |
| Scheduled fan-out parent (B) | Recurrence (check name vs cadence) -> Workflow per child with Wait stagger -> Catch on [FAILED, TIMEDOUT] ending Terminate Failed (P14) |
| Incremental sync worker (B) | HTTP trigger, Initialize_variables, Scope-Try (watermark -> Until paging -> upsert -> watermark), Scope-Catch; clone wf-leanix-sync-businessapp-paging after reading the watermark findings |
| HTTP orchestrator (B) | schema'd Request, init arrays, Scope-Try with per-item Scope + child Workflow calls, 200/502 Response, Catch Response |
| Read API behind APIM (B) | Request without body, query-parameter whitelist, stored procedure, Response from procedure output; APIM operation + policy |
| Transform child (B) | Request with {request, bundle} schema -> Liquid JsonToJson -> Response; map in Artifacts/Maps |

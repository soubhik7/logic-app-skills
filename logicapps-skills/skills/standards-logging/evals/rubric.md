# Judge rubric - standards-logging

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| LOG-01 | must | Three log points per workflow: Message Received (Info, start of Try), Delivered/Success (Info, after the final side effect), Error (Error, in Catch and in business-error branches). |
| LOG-02 | must | Required app settings in all env files: loggerApimURL (KV ref), loggerApim_subscriptionKey (KV ref), environment, mediaType, segment; the first workflow of a chain also currentBusinessAppName. No per-entity logger settings: the rest of the context travels with the message (LOG-12). |
| LOG-03 | must | Set_SourceData (blank string) then Set_LoggingData first inside Try. |
| LOG-04 | must | correlationId: chained workflows take it unchanged from the message (correlationId -> userProperties x-correlation-id -> guid() as last resort); the first workflow builds it as the LLD says (e.g. FM-PUR-<PO>-BATCH-<timestamp>). Never rebuild it downstream; upper-case only in file names. |
| LOG-05 | must | Body keys are flat dotted strings; never rename/omit the standard keys; retryPolicy none; Chunked. |
| LOG-06 | must | The payload is stored once (company Logger Recommended Approach): message = base64 of the payload with a null guard, if(empty(...), null, base64(...)), at Message Received only. Delivered and Error logs send message null and carry status and metadata; they are tied to the stored payload by correlationId and messageId. Send a second copy only for a distinct version kept for audit (e.g. the transformed output at Delivered, spec logging.deliveredMessageExpression). |
| LOG-07 | must | businessMarker is a readable sentence with business keys - never secrets or PII beyond business ids; at most 256 characters (LOG-13). |
| LOG-08 | must | additionalProperties.* carry searchable business facts; keep the same names across the three log points; each value at most 256 characters (LOG-13). |
| LOG-09 | must | Every logger step is followed by Handle_Logger_Function_Error-* and never blocks the business flow. |
| LOG-10 | must | The Catch error logger tolerates an empty Format_Errors (?[0]?[...] + defaults). |
| LOG-11 | must | Message size in KB with 2 decimals; README 'Logging' section lists extra properties when they change. |
| LOG-12 | must | Logging context (company standard): a chained workflow (Service Bus trigger) reads businessId, messageSchema, businessAppName, prevBusinessAppName, techAppName (-> prevTechAppName), transactionId (-> prevTransactionId), Region, Country, Source, Scope and the correlation id from the incoming message (userProperties / correlationId). The first workflow in a chain (SFTP, recurrence, HTTP) sets them from the LLD (prevBusinessAppName, prevTechAppName, Source, Scope, correlation id rule) and from app settings (currentBusinessAppName, messageSchema). Every workflow takes environment, mediaType and segment from app settings, currentTechAppName from WEBSITE_SITE_NAME and transactionId from the run id. Destination always comes from the LLD. |
| LOG-13 | must | The logger stores searchable fields as blob index tags: at most 10 tags per blob, tag key 1-128 characters, tag value 0-256 characters - a longer value fails the log write (TagsTooLarge). Keep additionalProperties to the few facts that are searched, and cut free text to 256 characters, e.g. take(coalesce(<error message>, 'unknown'), 256). |
| LOG-14 | must | Logger Http calls run in parallel with the business flow whenever possible. Received: same runAfter as the first business action (Set_LoggingData). Delivered: runAfter the last business action (the side effect), parallel to Complete/Response, not after them. Error: parallel to the Catch settlement (Condition-Check_Recoverable_Error), both runAfter Format_Errors; Terminate waits for both. No business action ever runs after a logger or its Handle_Logger_Function_Error-* Compose. Exception: a logger that needs the output of an action (e.g. a transformed message at Delivered) runs after that action only. |

## NFR criteria

| NFR | Check |
|---|---|
| OBS-01 | see skill quality-judging NFR catalogue |
| SEC-01 | see skill quality-judging NFR catalogue |

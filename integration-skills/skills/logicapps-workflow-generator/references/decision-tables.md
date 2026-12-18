<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App Workflow Generator (spec → output folder) - decision tables

## GEN-DT-steps - step.kind -> workflow.json action shape

| kind | catalogId | inputs |
|---|---|---|
| compose | action.compose | inputs.inputs = spec step.inputs.value (expression or object) |
| setVariable | action.setVariable | inputs.name + inputs.value from spec step.inputs |
| parseJson | action.parseJson | inputs.content + inputs.schema from spec step.inputs |
| http | action.http | method from step.method; uri = concat(@appsetting('<uriSetting>'), step.inputs.path); subscriptionKeySetting -> Ocp-Apim-Subscription-Key header; retryPolicy fixed 5x PT10S (R6, company standard); Chunked; B-402 options: step.headers (merged), step.retryPolicy (replaces default), step.secureData (runtimeConfiguration.secureData inputs+outputs), inputs.uriExpression (replaces concat(appsetting, path)), step.auth { type Basic (usernameSetting, passwordSetting) \| ManagedServiceIdentity (audience or audienceSetting) \| oauthToken (tokenAction [, tokenExpression]; default expression UNVERIFIED) } |
| xslt | builtin Xslt (verified in I002659A, Teta) | type Xslt; inputs.content = step.inputs.content; inputs.map = { source: LogicApp, name: step.inputs.mapName }. Missing content/mapName -> TODO (B-401) |
| liquid | builtin Liquid (verified in I002659A) | type Liquid, kind = step.inputs.liquidKind (default JsonToJson; other kinds UNVERIFIED); inputs.content; inputs.map = { source: LogicApp, name: step.inputs.mapName } (B-401) |
| select | action.select | from + select from step.inputs |
| query | action.query | from wrapped in coalesce(..., json('[]')); where from step.inputs.where |
| workflow | action.workflow | workflowApp.id from step.inputs.workflowId; body from step.inputs.body |
| wait | action.wait | interval from step.inputs |
| serviceProvider | step.catalogId (required) | copy entire serviceProviderConfiguration verbatim; fill parameters VALUES from step.parameters; op.serviceBus.sendMessage (Profile A): message.correlationId = LoggingData.correlationId (unchanged) and userProperties businessAppName, businessId, messageSchema, techAppName, transactionId, prevBusinessAppName, segment, Region, Country, Source, Scope, Destination are added from LoggingData unless the spec sets them (GEN-08) |
| if | action.if | expression from step.condition (WDL object); then = resolved sub-steps; else = resolved sub-steps (may be empty) |
| foreach | action.foreach | foreach = coalesce(step.foreach, json('[]')); body = resolved sub-steps; sequential = step.sequential; operationOptions = Sequential when step.sequential=true |
| raw | optional | verbatim from step.action; flag UNVERIFIED unless step.catalogId given and tier=verifiedInRepo |
| solacePublish | pattern.solace.restPublish | Http POST @{appsetting(setting.baseUrlSetting \| 'SolaceEndpointBaseURL')}/<inputs.topicExpression>; Basic auth setting.usernameSetting \| 'SolaceUsername' and setting.passwordSetting \| 'SolacePassword' (both Key Vault); headers in lowercase: solace-delivery-mode: persistent, solace-dmq-eligible: true, solace-user-property-x-correlation-id, -x-business-id, -x-transaction-id, -x-business-app-name, -x-tech-app-name, -x-message-schema, -x-applicable-business-segment (from the segment app setting, e.g. petc-rc); optional -x-custom-value, -x-file-name, -x-publisher-environment (DEV\|QA\|PRE-PROD\|PROD\|DR); values from LoggingData (never regenerated); inputs.body; inputs.fileNameExpression / customValueExpression optional; retry fixed 5x PT10S; secureData inputs |

## GEN-DT-triggers - spec trigger.type -> catalog codeView id

| type | catalogId | notes |
|---|---|---|
| request | trigger.request | method + relativePath + schema from spec |
| recurrence | trigger.recurrence | frequency + interval from spec; timeZone UTC default; concurrency runs 1 default |
| serviceBusQueue | trigger.serviceBus.queue.peekLock | queueName = @appsetting(spec.trigger.queueSetting); concurrency from spec.trigger.concurrency |
| serviceBusTopic | trigger.serviceBus.topic.peekLock | topicName + subscriptionName from spec trigger settings |
| sftpFileAdded | trigger.sftp.fileAdded | folderPath = @appsetting(spec.trigger.folderSetting) |

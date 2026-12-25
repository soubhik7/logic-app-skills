<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logging (Common Azure Logger via APIM) - examples

## LOG-EX-sourceData - Set_SourceData

Source: skill:standards-logging

```json
{
  "Set_SourceData": {
    "type": "SetVariable",
    "inputs": {
      "name": "SourceData",
      "value": ""
    }
  }
}
```

## LOG-EX-loggingData - Set_LoggingData (chained workflow, Service Bus trigger)

Source: skill:standards-logging

```json
{
  "Set_LoggingData": {
    "type": "SetVariable",
    "inputs": {
      "name": "LoggingData",
      "value": {
        "messageId": "@{triggerBody()?['messageId']}",
        "correlationId": "@{coalesce(triggerBody()?['correlationId'], triggerBody()?['userProperties']?['x-correlation-id'], guid())}",
        "businessId": "@{triggerBody()?['userProperties']?['businessId']}",
        "messageSchema": "@{triggerBody()?['userProperties']?['messageSchema']}",
        "currentBusinessAppName": "@{triggerBody()?['userProperties']?['businessAppName']}",
        "prevBusinessAppName": "@{triggerBody()?['userProperties']?['prevBusinessAppName']}",
        "prevTechAppName": "@{triggerBody()?['userProperties']?['techAppName']}",
        "prevTransactionId": "@{triggerBody()?['userProperties']?['transactionId']}",
        "region": "@{triggerBody()?['userProperties']?['Region']}",
        "country": "@{triggerBody()?['userProperties']?['Country']}",
        "Source": "@{triggerBody()?['userProperties']?['Source']}",
        "Scope": "@{triggerBody()?['userProperties']?['Scope']}",
        "Destination": "<target system from the LLD>",
        "runId": "@{workflow()?['run']?['name']}",
        "technicalMarker": "@{workflow()?['name']}",
        "applicationTimestamp": "@{utcNow()}",
        "environment": "@{appsetting('environment')}",
        "serverName": "@{concat('AIS-', appsetting('environment'))}",
        "currentTechAppName": "@{appsetting('WEBSITE_SITE_NAME')}",
        "mediaType": "@{appsetting('mediaType')}",
        "segment": "@{appsetting('segment')}",
        "severityInfo": "info",
        "severityError": "Error"
      }
    }
  }
}
```

## LOG-EX-loggingDataFirst - Set_LoggingData (first workflow of a chain, e.g. SFTP trigger - wf-FMtoSB-Publish)

Source: reference build P2F wf-FMtoSB-Publish#Set_LoggingData

```json
{
  "Set_LoggingData": {
    "type": "SetVariable",
    "inputs": {
      "name": "LoggingData",
      "value": {
        "messageId": "@{workflow()?['run']?['name']}",
        "correlationId": "<rule from the LLD, e.g. FM-PUR-<PO>-BATCH-<timestamp>>",
        "businessId": "<business key from the payload, or NA>",
        "messageSchema": "<from the LLD>",
        "currentBusinessAppName": "@{appsetting('currentBusinessAppName')}",
        "prevBusinessAppName": "FM",
        "prevTechAppName": "SFTP",
        "prevTransactionId": "",
        "Source": "FM",
        "Scope": "P2F",
        "Destination": "ASB",
        "runId": "@{workflow()?['run']?['name']}",
        "currentTechAppName": "@{appsetting('WEBSITE_SITE_NAME')}",
        "environment": "@{appsetting('environment')}",
        "mediaType": "@{appsetting('mediaType')}",
        "segment": "@{appsetting('segment')}"
      }
    }
  }
}
```

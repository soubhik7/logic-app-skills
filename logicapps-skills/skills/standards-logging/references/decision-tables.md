<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logging (Common Azure Logger via APIM) - decision tables

## LOG-DT-points - What varies per log point

| field | Received | Delivered | Error |
|---|---|---|---|
| severity / severityDescription | severityInfo | severityInfo | severityError |
| additionalProperties.TerminalState | InProgress | Completed | Error |
| additionalProperties.ProcessingState | InProgress | Completed | Error |
| additionalProperties.DeliveryStatus | Received | Delivered | Failed |
| message | trigger body, base64 (the one stored copy) | null - or the distinct transformed output when it must be kept for audit | null (payload already stored at Received; linked by correlationId/messageId) |
| extra | companyCode, business doc no. | + partner, filePath | error.message, error.kind, error.stack |
| businessMarker | <what> received from <where>. | what was written where | Failed in Action: '<name>' due to <reason> |

## LOG-DT-errorFields - Error-only fields

| field | value |
|---|---|
| error.message | root-cause message: outputs.body.fault.faultstring -> body.error.message -> body.message -> code -> default |
| error.kind | status code: outputs.statusCode -> error.code -> code |
| error.stack | JSON string with uri, startTime, endTime, trackingId, clientTrackingId, code, status, error.message |
| business errors (no receiver) | fixed error.message, error.kind '400', descriptive error.stack JSON |

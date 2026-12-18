<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Readiness Gate (classify pattern, check required facts, ask only what is missing) - decision tables

## LLDR-DT-pattern - LLD signal -> integration pattern -> mandatory capabilities (classify per workflow, not per LLD)

| signal | pattern | mandatoryCapabilities |
|---|---|---|
| Trigger: file arrival (SFTP/Blob); the workflow validates/transforms and hands the message to a queue/topic, no synchronous response | file-to-queue | trigger:sftpFileAdded (or connector:azureBlob), artifact:servicebus-entity, pattern:try-catch, pattern:logging-common-logger (or logging-datadog) |
| Trigger: HTTP Request behind APIM; the workflow validates/transforms and hands the message to a queue/topic, responds 202 (async hand-off) | api-to-queue | trigger:request, artifact:apim-api, artifact:servicebus-entity, pattern:try-catch, pattern:http-api |
| Trigger: HTTP Request behind APIM; the workflow calls a backend synchronously and maps/returns the backend's response in the same run | sync-proxy | trigger:request, artifact:apim-api, connector:http, pattern:sync-api-facade |
| Trigger: Recurrence; the workflow pulls a backend API/DB, tracks a watermark and pages through results | scheduled-pull | trigger:recurrence, pattern:watermark-paging, connector:http or connector:sql or connector:azureCosmosDB |
| Trigger: Service Bus queue/topic (peek-lock); the workflow transforms and publishes/forwards to another downstream system with no caller to respond to | pub-sub | trigger:serviceBusQueue or trigger:serviceBusTopic, connector:solace or connector:http or connector:mq, pattern:try-catch, pattern:logging-common-logger (or logging-datadog) |
| A solution chains two or more of the above (e.g. SFTP file -> queue, then queue -> Solace publish, as in I002659A Lucernex and I003797 Teta) | composite - classify each workflow separately | union of the mandatory capabilities of every pattern matched; readiness.json lists one pattern per workflow id, never one pattern for the whole solution |

## LLDR-DT-status - Fact search result -> status -> action

| result | status | action |
|---|---|---|
| LLD states the fact explicitly, with a section/row reference | FOUND | Record the lldRef; no question raised |
| LLD is silent on the fact everywhere a reasonable reader would expect it | MISSING | BLOCKER: add to questions.json, status open, blocks Gate A (exit 3). MAJOR: add to questions.json, status open, does not block Gate A but must be resolved or explicitly deferred before build starts on that artifact. MINOR: add to questions.json with proposedDefault from the fact's assumedDefault; may be accepted as 'assumed' (ASSUMED-DEFAULT, needs approvals.json sign-off, B-203) |
| LLD states the fact but contradicts itself, says 'TBD'/'NA' without being a genuine not-applicable, or gives a value in an unexpected unit/format | AMBIGUOUS | Same per-severity action as MISSING, but questionTemplate should quote the conflicting LLD text so the user can resolve it quickly |
| Capability is named in the LLD as explicitly out of scope / not applicable for this solution | FOUND (out-of-scope) | questions.json row status out-of-scope; no fact search needed for that capability's remaining facts |

## LLDR-DT-exit - Readiness result -> tool exit code

| result | exit | meaning |
|---|---|---|
| Any BLOCKER fact is MISSING or AMBIGUOUS and not status answered/assumed/out-of-scope in questions.json | 3 | Stop. Gate A must not be presented. Hand questions.json (BLOCKER rows) to the user. |
| No open BLOCKER, but open MAJOR facts exist | 1 | Gate A may be presented, but it must list the open MAJOR questions as explicit open items (ORC-02), not silently build around them |
| No open BLOCKER or MAJOR; only MINOR facts open or assumed | 0 | Ready. MINOR facts accepted as ASSUMED-DEFAULT are listed in the Gate A summary and recorded in approvals.json once approved |
| capabilities.json or the LLD cannot be read/parsed | 2 | Tool/input error, not a readiness result; fix the input and re-run |

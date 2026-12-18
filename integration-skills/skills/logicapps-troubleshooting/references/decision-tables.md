<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Troubleshooting - decision tables

## TRB-DT-symptoms - Symptom -> check first

| symptom | check |
|---|---|
| Trigger never fires | FlowState, queue name per env, queue exists, Receiver role, host.json concurrency, kind, app running, Recurrence block (frequency vs name) |
| Fires repeatedly / duplicates | lock expired before Complete, message not completed on a path, MaxDeliveryCount, missing idempotency, resubmit |
| InvalidTemplate | wrong function, null access without ?[]/coalesce, quoting/interpolation - read the quoted expression |
| ActionFailed on Http | 401/403 auth or APIM key; 404 URL/setting; 429 throttle; 5xx downstream; NameResolutionFailure/timeout -> network/firewall/DNS/private endpoint |
| MessageLockLost | processing exceeded the lock: raise LockDuration, shorten work, or split |
| Xslt failure | bad input conversion, namespace mismatch, map not found, XSLT version feature; test the map locally |
| Liquid output not valid JSON | unescaped quotes/backslashes/newlines in data, missing commas, empty unquoted numbers |
| ParseJson fails | required too strict, type mismatch, nulls -> ["string","null"] |
| SFTP errors | host key/port, key format, path, permissions, file locked, firewall IP |
| KeyVaultReferenceNotFound / empty setting | secret name/version, MI access, token not replaced |
| Connector action fails: connection not found | connections.json missing the connectionName/referenceName (StarterKit: sql, AzureCosmosDB, visualstudioteamservices) |
| Variables wrong in loops | parallel Foreach with SetVariable race -> sequential or Select |
| Catch runs but flow Succeeded / caller never answered | Catch without Terminate Failed or Response; Catch runAfter not listening on FAILED |
| Works in designer, fails on deploy | designer reformatted settings; missing connections.json entry; managed vs built-in mismatch |
| Slow / timeouts | chunking, payload size, sequential loops, downstream latency, throttling, Until page limits |
| Logger noise/failures | APIM URL/key setting; retry none by design; Handle_Logger isolates |

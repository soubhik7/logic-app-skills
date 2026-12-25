<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Triggers - notes

## 3. HTTP Request (synchronous API / webhook)

- Verified shapes in the StarterKit app (`logicapps-http-api`): trigger name `When_an_HTTP_request_is_received`, `"type": "Request", "kind": "Http"`, no `method` (any verb) and either (a) no `inputs` at all - sync workers called without a body and the read API that uses `triggerOutputs()?['queries']`, or (b) a `schema` for child/orchestrator inputs. Schema tips seen: nullable optionals `"type": ["string","null"]`, `"workItemIds": {"type":["array","null"],"items":{"type":"integer"}}`, "any type" as `{}` (e.g. `epicId` may be a scalar or an array - normalise it, see `logicapps-http-api` section 5), `enum` and `minimum` for fixed vocabularies, and `required` only for fields the workflow cannot default.

## 4. Recurrence (scheduled)

- Always `timeZone: "UTC"` and concurrency `1` unless idempotent.

- Name and settings must agree. The existing trigger is named `Recurrence_30_min` but is `{ "interval": 30, "frequency": "Hour" }` = every 30 hours. Use `"frequency": "Minute"` for 30 minutes, and review any trigger whose name states a cadence against its `recurrence` block. Also add `timeZone` and `runtimeConfiguration.concurrency.runs: 1` (absent today) so a slow run is not overlapped by the next one.

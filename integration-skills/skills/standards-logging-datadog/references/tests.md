<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logging to Datadog (sink override) - tests and anti-patterns

## Test scenarios

| id | scenario | expected |
|---|---|---|
| DDG-T1 | Datadog unreachable | flow still completes, message settled |
| DDG-T2 | invalid API key | same as T1 |
| DDG-T3 | error event | payload fields present, no secrets/PII |
| DDG-T4 | multiple events in a run | identical correlation id |

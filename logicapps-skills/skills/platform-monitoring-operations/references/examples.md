<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Monitoring & Operations - examples

## MON-EX-kql - Starter KQL (verify table names in the workspace)

Source: skill:platform-monitoring-operations

```kusto
// Failed runs last 24h per workflow
requests
| where timestamp > ago(24h) and success == false
| summarize failures = count() by workflow = tostring(customDimensions["Category"]), bin(timestamp, 1h)

// Trace one business transaction by correlation id
union traces, customEvents
| where timestamp > ago(7d)
| where tostring(customDimensions) has "<correlationId or business key>"
| order by timestamp asc

// Exceptions grouped by message
exceptions | where timestamp > ago(24h) | summarize count() by outerMessage | top 20 by count_
```

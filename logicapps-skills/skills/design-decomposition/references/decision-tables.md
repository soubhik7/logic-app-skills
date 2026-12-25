<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Decomposition - decision tables

## DEC-DT-split - When to split

| signal | action |
|---|---|
| > ~40 actions or > 3 nesting levels | split into stages |
| Same sub-flow used by 2+ workflows | shared child workflow |
| Independent stage with its own retry/recovery | separate workflow joined by queue |
| Per-item processing needing its own Try/Catch and logs | child workflow called from Foreach |
| Different trigger/lifecycle (callback, schedule) | separate workflow |
| Otherwise | keep ONE workflow (simpler, one run history) |

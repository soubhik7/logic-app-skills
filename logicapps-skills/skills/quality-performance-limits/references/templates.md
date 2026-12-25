<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Performance & Limits - templates

## PERF-T-sizing - Sizing worksheet (Design Brief)

```text
Peak msgs/min: __   Avg size: __ KB   Actions per run: __   Avg run time: __ s
Concurrent runs needed = peak/min * avg run s / 60 = __   -> set concurrency to __
Downstream capacity (req/s): __   Lock duration needed >= p99 run time * 1.5 = __
Daily action executions = msgs/day * actions per run = __   (cost driver on Consumption; Standard = plan + storage)
```

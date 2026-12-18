<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Error Handling - tests and anti-patterns

## Anti-patterns

| id | text | fix |
|---|---|---|
| ERR-AP-1 | Catch scope that ends Succeeded (hides failures) | Terminate Failed / Response 500 |
| ERR-AP-2 | Skipping Complete on non-recoverable errors (infinite redelivery noise) | Complete + Error log + Terminate 400 |
| ERR-AP-3 | Dead-lettering without reason/description | reason + truncated description |
| ERR-AP-4 | Logger action in the runAfter chain of business logic | chain from business predecessors |
| ERR-AP-5 | Hard-coded status codes without fallback 500 | coalesce(..., 500) |
| ERR-AP-6 | Catching errors by runAfter on every single action instead of one Try/Catch | one Try/Catch |

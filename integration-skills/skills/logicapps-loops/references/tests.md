<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Loops & Collections - tests and anti-patterns

## Anti-patterns

| id | text | fix |
|---|---|---|
| LOOP-AP-1 | Foreach over body('X') without coalesce | coalesce(..., json('[]')) |
| LOOP-AP-2 | Foreach just to build a new array | Select |
| LOOP-AP-3 | Parallel Foreach mutating a variable | repetitions 1 / Select / keyed entries |
| LOOP-AP-4 | Until without limits; Until calling non-idempotent actions | limits + idempotent steps |
| LOOP-AP-5 | Logger at Info once per item | summary log after the loop |

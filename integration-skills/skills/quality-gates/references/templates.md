<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Workflow Quality Gates (evidence-based completion) - templates

## QG-T-report - Report format

Target path: `docs/quality/<wf>-quality-gates.md`

```markdown
# Quality gates - <workflow>   Skills v<x.y.z> (integrity OK)   Date <yyyy-mm-dd>
| Gate | Status | Evidence (file:line, command + result, test id) | Action / owner if not Passed |
|---|---|---|---|
| Q1 Requirements | Passed | traceability: 14 OK / 0 MISSING (docs/design/wf-x.md s.9) | - |
| Q8 Tests | Blocked | SpecFlow project builds; not run - no test environment | run dotnet test in CI; owner: dev team |
Overall: READY | NOT READY | READY WITH BLOCKERS (list)
Not verified in this session: <deploy, runtime in Azure, partner acceptance, ...>
```

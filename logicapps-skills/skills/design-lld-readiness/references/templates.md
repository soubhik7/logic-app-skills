<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Readiness Gate (classify pattern, check required facts, ask only what is missing) - templates

## LLDR-T-readiness - READINESS.md section per workflow

```text
## <workflow id/name> - pattern: <pattern> - score: <found>/<total> (<percent>%)
| Fact | Capability | Severity | Status | LLD ref | Notes |
|---|---|---|---|---|---|
| <factId short name> | <capability id> | BLOCKER/MAJOR/MINOR | FOUND/MISSING/AMBIGUOUS | <section/row or '-'> | <quote or reason> |
```

## LLDR-T-question - questions.json row (rendered into READINESS.md 'Open questions')

```json
{ "id": "Q<n>", "lldRef": "<section hint or found-but-ambiguous quote>", "capability": "<capability id>", "factId": "<requiredFacts[].id>", "severity": "BLOCKER|MAJOR|MINOR", "question": "<rendered questionTemplate>", "proposedDefault": "<assumedDefault, only if assumedDefaultAllowed>", "status": "open" }
```

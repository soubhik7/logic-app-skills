<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App SDLC Orchestrator (BRD / HLD / LLD -> production) - templates

## ORC-T-final - Final response format

```text
Delivered: <workflows, maps, settings, pipelines, docs, tests>
Gates: G1 ok | G2 ok | G3 ok | ...
Traceability: <n> OK / <n> MISSING / <n> DEVIATION
Validator: <result>   Tests: <written/built/run>
ASSUMED-DEFAULT items: <list>
You must provision: <Key Vault secrets, queues, routing rows, SFTP folders, APIM subscriptions, RBAC>
Not verified: <runtime behaviour in Azure, partner acceptance>
Quality gates (quality-gates): Q1..Q11 Passed/Failed/Blocked/N/A  Overall: READY | NOT READY | READY WITH BLOCKERS
Skills version: <from .skills-lock.json>   Integrity: OK
UNVERIFIED items (need evidence): <list, or none>
Skill proposals raised: <SP ids, or none>
```

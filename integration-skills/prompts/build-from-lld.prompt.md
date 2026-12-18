---
description: "Build an integration from its LLD through the governed inner loop (readiness, decisions, approval, build, checks, judges, Gate B)"
agent: "orchestrator"
---

Build integration **${input:integration:Folder under docs/integrations, e.g. I003797-teta-payroll}** from `docs/integrations/${input:integration}/lld/lld.md`.

Follow agent `orchestrator` and skill `orchestration-lld-build` step by step:
0. Strip PII from the LLD first (`Invoke-LldPiiRedaction.ps1 -Integration ${input:integration}`, LBO-12); show me the counts per category, then continue. Every later step reads `lld-redacted.md`.
1. Review pending decisions, facts awaiting approval and `reconciliation.md` with me first, and load this LLD's memory (`Get-IntegrationMemory.ps1`).
2. Readiness (subagent `readiness-reviewer`); put every BLOCKER question to me.
3. Plan (subagent `planner`); propose a decision entry for every choice.
4. Stop at Gate A until I approve the entries in `decisions.md`.
5. Build, self-check, verify, judge, then Gate B.
6. Record the session episode (and a lesson for every failure you fixed) in `memory/` before you finish.

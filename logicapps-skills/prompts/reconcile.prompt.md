---
description: "Reconcile decisions with the code and explain the to-do list"
agent: "orchestrator"
---

Run `pwsh -NoProfile -File .github/skills/governance-decision-log/scripts/Invoke-DecisionReconciliation.ps1 -Integration ${input:integration}` and explain each FAIL / WARN in `docs/integrations/${input:integration}/reconciliation.md`. For built-not-decided items propose decision entries (Add-DecisionEntry.ps1); never approve them.

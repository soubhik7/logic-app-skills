# Outer-loop tooling (step 9, not built yet)

Planned: `Get-LedgerRuns.ps1` (collect `.ledger/runs.jsonl`, decisions, validator/test results, reconciliation drift and the agent-vs-merged diff from project repos), `Invoke-OuterJudge.ps1` (reasoning-tier judge on golden cases + sampled builds, calibrated), `Group-Failures.ps1` (cluster -> skill/rule or gap) and `New-SkillChangeProposal.ps1` (PR = rule change + a new eval case reproducing the failure).

Today: `skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1` and `skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1` write proposals by hand.

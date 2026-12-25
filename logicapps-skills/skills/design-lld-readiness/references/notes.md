<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Readiness Gate (classify pattern, check required facts, ask only what is missing) - notes

## Pattern classification

Verified against I002659A (Lucernex): wf-MarsSFTP2ASB-JournalEntry classifies as file-to-queue, wf-ASB2Solace-JournalEntry classifies as pub-sub. I003797 (Teta): wf-TetaToASB-Publish classifies as api-to-queue (Request trigger behind APIM), wf-ASBToSolace-Publish classifies as pub-sub. Both solutions are a file-to-queue/api-to-queue + pub-sub composite, confirming LLDR-DT-pattern's composite row.

## Clarification loop sign-off (B-202/B-203)

Ran skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 against the Lucernex example (exit 3, 6 open MINOR), then skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 -All with a named approver: 6 approvals.json rows written, matching questions.json rows flipped to assumed with answeredBy = the approver. Re-ran Test-LldReadiness.ps1: open MINOR dropped to 0, approvalId preserved on every assumed row (LLDR-04 now covers approvalId too).

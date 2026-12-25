---
name: governance-decision-log
description: "How to record, approve and reconcile every integration decision in docs/integrations/<ID>/decisions.md - entry format, types (design, gate, assumption, deviation, question), the agent-proposes / person-approves rule, machine-checkable verify expressions, supersedes chains and the reconciliation job (decided-not-built, built-not-decided, re-approval on LLD change). Use whenever a choice, default, assumption, deviation, GAP or Gate A/B is made for an integration, and at session start to review pending decisions."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Decision log (inner-loop decision store)"
  status: "proposed"
  since: "3.0.0"
  phase: "design"
  source-phase: "governance"
  profiles: "A,B"
  group: "governance"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Decision log (inner-loop decision store)

Every choice the agent makes for an integration - including defaults and assumptions - is a decision entry in docs/integrations/<ID>/decisions.md. The agent only appends 'status: proposed' entries with scripts/Add-DecisionEntry.ps1; a person approves by editing the file or the PR. scripts/Invoke-DecisionReconciliation.ps1 (PR, nightly, agentStop) compares decisions with the code and writes reconciliation.md, the human's to-do list for the next session.

## When to use

- Recording a design choice, default, assumption, deviation from the LLD, open question / GAP, or Gate A / Gate B
- Starting a session on an integration (review pending decisions and reconciliation.md first)
- Changing an earlier decision (propose a superseding entry)
- Explaining to a person how to approve a decision

## Not for

- Changing skills or standards (use governance-skill-learning)
- Answering readiness questions (questions.json, design-lld-readiness)

## Load first

Read these skills before this one: `governance-grounding`.

## Inputs

- docs/integrations/<ID>/lld/lld.md (input, immutable)
- docs/integrations/<ID>/questions.json
- approved decisions

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **DLOG-01** `must` - Record every choice - design choice, applied default, assumption, deviation from the LLD, GAP answer request, Gate A / Gate B - as an entry BEFORE building the artifact that depends on it. A choice in code without an entry is a defect (reconciliation: built-not-decided).
- **DLOG-02** `mustNot` - The agent never writes status approved / rejected / superseded, approved-by or approved-on, and never runs Set-GateApproval.ps1 or Approve-AssumedDefaults.ps1. The preToolUse guard blocks it.
- **DLOG-03** `must` - Append entries only with scripts/Add-DecisionEntry.ps1 (it assigns DEC-<ID>-<NNN>, status proposed, proposed-by with session time, and the LLD sha256). Never edit or delete an existing entry; to change a decision propose a new entry with supersedes.
- **DLOG-04** `must` - Approval is a person editing decisions.md (in the file or the PR): status approved, approved-by @handle, approved-on yyyy-mm-dd. A chat 'yes' is not an approval - ask the person to record it. The approver must be a CODEOWNER of decisions.md.
- **DLOG-05** `must` - evidence cites the LLD section with the LLD sha256 prefix (lld.md#4.2 (sha256 9f3c...)), a skill rule id, or an answered question id (Qn). An approval tied to an older LLD hash needs re-approval.
- **DLOG-06** `must` - verify is machine-checkable (DLOG-DT-verify) so reconciliation can prove the decision is built; use 'manual: <what a reviewer checks>' only when no check fits.
- **DLOG-07** `must` - affects lists every repo-relative file the decision changes; reconciliation fails when an approved decision's affects file is missing.
- **DLOG-08** `must` - At session start ask the person about every pending (proposed) entry the sessionStart hook lists, and fix reconciliation.md FAIL items before new work.
- **DLOG-09** `should` - One decision per entry; design entries list at least two options and say which was chosen and why.
- **DLOG-10** `must` - Gate A and Gate B are type gate entries; nothing is built before the Gate A entry and the design / assumption entries the plan depends on are approved.

## Procedure

1. **Read state**
   - Read decisions.md (pending entries) and reconciliation.md (to-do list)
   - Ask the person about pending entries; do not re-propose what is already pending
2. **Propose**
   - For each choice run scripts/Add-DecisionEntry.ps1 with type, title, context, options, decision, rationale, evidence, affects, verify
   - Tell the person which ids wait for approval and how to approve (DLOG-04)
3. **Wait for approval**
   - Build only what approved entries cover; a rejected entry means re-plan with a new proposal
4. **Build and cite**
   - Cite the DEC id for each applied choice in BUILD-REPORT.md and TRACEABILITY.md
5. **Reconcile**
   - Run scripts/Invoke-DecisionReconciliation.ps1 -Integration <ID> -Fast; fix decided-not-built, propose entries for built-not-decided

## Outputs

- `docs/integrations/<ID>/decisions.md` - Decision store (agent appends proposed entries; a person approves)
- `docs/integrations/<ID>/reconciliation.md` - Generated by Invoke-DecisionReconciliation.ps1 - do not edit

## Checklist

- [ ] **DLOG-CL-1** Every choice in the build has an entry (reconciliation shows no built-not-decided)
- [ ] **DLOG-CL-2** Every applied entry is approved by a CODEOWNER, against the current LLD hash
- [ ] **DLOG-CL-3** Every approved entry has a passing verify and existing affects files
- [ ] **DLOG-CL-4** Gate A and Gate B entries exist and are approved
- [ ] **DLOG-CL-5** No entry was edited or deleted by the agent (git diff shows appends only)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - DLOG-DT-type Which entry type; DLOG-DT-verify verify expressions (joined with ' && '); DLOG-DT-recon Reconciliation findings
- [references/templates.md](references/templates.md) - DLOG-T-entry Decision entry (written by Add-DecisionEntry.ps1)

## Scripts

- `scripts/Add-DecisionEntry.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Add-MemoryEntry.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/DecisionLib.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Get-IntegrationMemory.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Invoke-DecisionReconciliation.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/Invoke-MemoryMaintenance.ps1` (run with `pwsh -NoProfile -File`)
- `scripts/MemoryLib.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`orchestration-lld-build`, `design-lld-readiness`, `quality-traceability-testing`, `governance-skill-learning`

## Next

`orchestration-lld-build`, `quality-traceability-testing`

Machine-readable rules: `assets/rules.json`.

---
name: design-lld-readiness
description: "Step 0 of any LLD build: classify every workflow in the LLD into an integration pattern (file-to-queue, api-to-queue, sync-proxy, scheduled-pull, pub-sub), then check each pattern's mandatory capabilities against capabilities.json 'requiredFacts'. Produces readiness.json, READINESS.md and questions.json so Gate A is never presented with a silent guess: BLOCKER facts stop the build, MAJOR facts become open questions, MINOR facts may be accepted as ASSUMED-DEFAULT. Use before design-intake / orchestration-lld-build extracts a solution spec, and again after every answer round."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "LLD Readiness Gate (classify pattern, check required facts, ask only what is missing)"
  status: "proposed"
  since: "2.2.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-lld-readiness"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# LLD Readiness Gate (classify pattern, check required facts, ask only what is missing)

LLD + workflow list -> pattern classification (LLDR-DT-pattern) -> mandatory capabilities per pattern -> requiredFacts check per capability (capabilities.json) -> readiness.json / READINESS.md / questions.json -> exit 3 while any BLOCKER fact is MISSING or AMBIGUOUS. Re-run after every answer round until 0 open BLOCKERs.

## When to use

- Before the LLD build orchestrator extracts a solution/workflow spec (step 0 of orchestration-lld-build)
- After the user answers open questions, to confirm no BLOCKER remains before Gate A
- A reviewer wants a one-page view of what the LLD does and does not state, per workflow

## Not for

- Deciding the Azure artifact for a step (orchestration-lld-build LBO-DT-build) - readiness only gates facts, it does not route artifacts
- Answers capture and sign-off bookkeeping beyond questions.json/approvals.json (that is standards-shared-assets / Gate A of the orchestrator)

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Inputs

- LLD document (Markdown/Word export) - the only source of facts
- orchestration-lld-build/assets/capabilities.json - capability vocabulary and requiredFacts
- docs/integrations/<id>/questions.json from a previous run, if resuming the clarification loop
- docs/integrations/<id>/approvals.json from a previous run, if any MINOR fact was already signed off (B-203)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LLDR-01** `must` - Classify every workflow in the LLD with LLDR-DT-pattern before checking facts; never check facts against a capability the workflow does not actually need.
- **LLDR-02** `must` - Every requiredFact with severity BLOCKER that is MISSING or AMBIGUOUS and not yet answered/assumed stops Gate A (exit 3); never let an agent proceed to build past an open BLOCKER.
- **LLDR-03** `mustNot` - Invent an lldRef. A fact is FOUND only when the agent can quote or cite the exact LLD section/row; otherwise it is MISSING or AMBIGUOUS (governance-grounding).
- **LLDR-04** `must` - Re-running readiness after answers are added must preserve every previously answered/assumed/out-of-scope row in questions.json; only add new rows or flip open -> answered/assumed, never silently drop a row.
- **LLDR-05** `must` - A MINOR fact accepted without an explicit answer is recorded as ASSUMED-DEFAULT (status assumed) with the exact default text from capabilities.json, and needs an approvals.json entry (skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1, approver name + date) before Gate A closes (B-203). Never set status to assumed by hand - only the tool keeps questions.json and approvals.json in agreement (sets approvalId).
- **LLDR-06** `must` - readiness.json and questions.json key every row by workflow id + capability id + factId, so the same fact asked for two different workflows (e.g. two SFTP triggers) is two rows, not one.
- **LLDR-07** `should` - Prefer updating capabilities.json requiredFacts (via a governance proposal) over hard-coding a one-off fact inside this skill; the fact list must stay in one place.
- **LLDR-08** `must` - Only MINOR facts may be approved as ASSUMED-DEFAULT (skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 rejects BLOCKER/MAJOR); those always need an explicit answered row (B-203).
- **LLDR-09** `must` - When a solution/workflow spec copies a value from an answered or assumed questions.json row, cite the question id (e.g. artifact lldRefs entry 'Q12') instead of writing a bare literal, so the grounding evidence register and the validator can trace it back (B-202, governance-grounding GRD-11).

## Procedure

0. **Preflight: integrity check; load governance-grounding. If docs/integrations/<id>/questions.json already exists, read answered/assumed rows first so re-runs do not re-ask them (status carries over by factId + workflow).**
1. **For every workflow/flow the LLD describes, classify its pattern with LLDR-DT-pattern. A solution is usually a chain of 2+ patterns (e.g. file-to-queue feeding a pub-sub publisher) - classify each workflow separately, never force one pattern onto the whole LLD.**
2. **Resolve each workflow's mandatory capability list (its trigger + connectors + transforms + any artifact/pattern capability named in the LLD, e.g. capability:pgp-encrypt-decrypt, capability:enterprise-lookup).**
3. **For every resolved capability, read capabilities.json 'requiredFacts'. For each fact, search the LLD section named in lldSectionHint (and the rest of the document) for the answer: FOUND (cite the exact LLD section/row), MISSING (not stated anywhere), AMBIGUOUS (stated but contradictory, 'TBD', or in a format the question can't be auto-resolved from).**
4. **Score: score = FOUND facts / total facts per workflow (and overall). Status per LLDR-DT-status.**
5. **Write readiness.json and READINESS.md (LLDR-T-readiness).**
6. **Write questions.json: one row per MISSING/AMBIGUOUS fact (LLDR-T-question), severity and proposedDefault copied from the fact when assumedDefaultAllowed is true. Merge with any previous questions.json: keep existing answers, add new rows, never delete an answered row.**
7. **Clarification loop: hand the open questions to the user (BLOCKER first). As answers come back, record them directly in questions.json (status answered, answer/answeredBy/answeredOn) - this is now grounded evidence (governance-grounding GRD-11, tag [ANSWER Qn]). For a MINOR question the user accepts without an explicit answer, run skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 with the approver's name - it flips the row to status assumed and appends a signed-off entry to approvals.json (approvals.schema.json, LLDR-05/B-203); never hand-edit status to assumed without going through the tool.**
8. **Re-run skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 after every answer round (same OutDir); it preserves every answered/assumed/out-of-scope row including approvalId (LLDR-04) and only asks about what is still open.**
9. **Exit code per LLDR-DT-exit. Report the summary (counts by severity and status) before Gate A, including every ASSUMED-DEFAULT item with its approvalId.**

## Outputs

- `docs/integrations/<solution.id>/readiness.json` - Machine form: per workflow, pattern, capability, fact -> status (FOUND/MISSING/AMBIGUOUS), lldRef when FOUND, severity, score
- `docs/integrations/<solution.id>/READINESS.md` - Human-readable table: fact, status, LLD ref, severity, score; one section per workflow
- `docs/integrations/<solution.id>/questions.json` - One row per MISSING/AMBIGUOUS fact (questions.schema.json); open/answered/assumed/out-of-scope. Answered/assumed rows are grounded evidence (governance-grounding GRD-11) - cite the question id ([ANSWER Qn]) wherever its value lands in a spec.
- `docs/integrations/<solution.id>/approvals.json` - Sign-off register (approvals.schema.json) for MINOR facts accepted as ASSUMED-DEFAULT (LLDR-05, B-203); written/appended by skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1, never by hand.

## Contract (capability routing)

- Provides: `check:lld-readiness`
- Modes: create
- Produces: `docs/integrations/<id>/readiness.json`, `docs/integrations/<id>/READINESS.md`, `docs/integrations/<id>/questions.json`, `docs/integrations/<id>/approvals.json (only when a MINOR fact is accepted as ASSUMED-DEFAULT, via skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1, B-203)`
- Entrypoint: `skills/design-lld-readiness/scripts/Test-LldReadiness.ps1`

## Checklist

- [ ] **LLDR-CL-1** Every workflow classified with a pattern from LLDR-DT-pattern
- [ ] **LLDR-CL-2** Every mandatory capability's requiredFacts checked; none skipped
- [ ] **LLDR-CL-3** readiness.json, READINESS.md, questions.json all written and consistent (same fact counts)
- [ ] **LLDR-CL-4** Exit code matches LLDR-DT-exit; 0 open BLOCKER before Gate A is presented
- [ ] **LLDR-CL-5** Previously answered/assumed questions.json rows preserved across re-runs, including approvalId
- [ ] **LLDR-CL-6** Every assumed row has a matching approvals.json entry (approver + date); none assumed by hand

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - LLDR-DT-pattern LLD signal -> integration pattern -> mandatory capabilities (classify per workflow, not per LLD); LLDR-DT-status Fact search result -> status -> action; LLDR-DT-exit Readiness result -> tool exit code
- [references/templates.md](references/templates.md) - LLDR-T-readiness READINESS.md section per workflow; LLDR-T-question questions.json row (rendered into READINESS.md 'Open questions')
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Scripts

- `scripts/Test-LldReadiness.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`orchestration-lld-build`, `design-intake`, `standards-shared-assets`, `governance-grounding`, `orchestration-sdlc`, `quality-traceability-testing`

## Next

`design-intake`, `orchestration-lld-build`

Machine-readable rules: `assets/rules.json`.

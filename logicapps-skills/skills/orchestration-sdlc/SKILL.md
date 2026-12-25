---
name: orchestration-sdlc
description: "Master end-to-end delivery workflow for Azure Logic Apps Standard - takes a business requirement (BRD), HLD, LLD, meeting notes or diagram all the way to deployed, monitored, documented workflows. Defines the phases, gates, artifacts and which skill to load at each phase. Use FIRST when the user hands over any business/design document or asks for a \"full end to end\" solution, before loading any other skill."
metadata:
  title: "Logic App SDLC Orchestrator (BRD / HLD / LLD -> production)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "start"
  profiles: "A,B"
  group: "orchestration"
  legacy-name: "logicapp-sdlc-orchestrator"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Logic App SDLC Orchestrator (BRD / HLD / LLD -> production)

Master end-to-end delivery workflow: phases, gates, artifacts and which skill to load at each phase. Only sequences; the named skills do the work. Never skip a gate; never write workflow.json before Gate 3.

## When to use

- The user hands over a BRD, HLD, LLD, meeting notes or diagram
- The user asks for a full end-to-end solution
- Before loading any other skill for such requests

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ORC-01** `mustNot` - Skip a gate, or write workflow.json before Gate 3.
- **ORC-02** `must` - Run a gate as: short summary (<= 15 lines: produced, decisions, ASSUMED-DEFAULT items, open questions) -> all open questions in ONE batch, each with a proposed default -> wait for approval.
- **ORC-03** `must` - On 'just build it / go ahead': mark every unknown ASSUMED-DEFAULT, record it in the artifact, list it prominently in the final summary, continue.
- **ORC-04** `must` - Traceability spine: REQ-001 -> HLD-C01 -> LLD step # -> action name -> Txx test -> README section; keep ids in the Design Brief 'LLD ref' column and in test scenario names.
- **ORC-05** `must` - Parallel sub-agents only if the user allows; one agent per workflow folder returning validator output; shared files (settings x5, connections.json, queue.json, routing-data.json) edited by ONE agent only.
- **ORC-06** `mustNot` - Claim completeness beyond what the audit and validator showed.

## Procedure

0.1. **Integrity check (governance-skills); stop on failure; note the skills version**
0.2. **Load governance-grounding; every concrete token needs a source tag**
0.3. **Look for an existing Design Brief, requirements, evidence register and skill proposals - resume instead of restarting**
0.4. **Inspect before generating: list existing workflows, shared child flows, maps, settings keys and connections; pick the reference workflow (per profile)**
0.5. **When the input is an LLD (ORC-DT-triage): run the readiness gate before Phase 3/4 - classify every workflow's pattern and check capabilities.json requiredFacts (skills/design-lld-readiness/scripts/Test-LldReadiness.ps1). Exit 3 (open BLOCKER) stops here; the questions go to the user before any Design Brief is drafted.** - skill `design-lld-readiness`
triage. **Classify the input and enter at the right phase (ORC-DT-triage)**
capability-map. **Before Phase 4: map every capability (trigger, each connector operation, auth, transform, persistence, error handling, logging sink, retry, idempotency, deployment) to skill + section + evidence tier + status COVERED/PARTIAL/GAP; PARTIAL/GAP -> search skills/repo/fetched docs, else raise an SP and continue provisionally**
plan. **Before modifying files: ordered list of files to create/change (workflows, settings x5, connections, maps, schemas, tests, docs, pipeline) with capability rows and REQ ids; build one workflow at a time; validate after each**

## Checklist

- [ ] **ORC-CL-1** Step 0 done (integrity, grounding, resume check, repo inspection)
- [ ] **ORC-CL-2** Capability map and implementation plan presented before changes
- [ ] **ORC-CL-3** Every gate run with summary + batched questions + approval
- [ ] **ORC-CL-4** Final report in the template format, including quality gates and UNVERIFIED items

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - ORC-DT-triage Input triage; ORC-DT-phases Phases, artifacts, gates; ORC-DT-sizing Scope sizing
- [references/templates.md](references/templates.md) - ORC-T-final Final response format
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`orchestration-lld-build`, `design-lld-readiness`, `governance-skills`, `governance-grounding`, `design-requirements-analysis`, `design-hld-architecture`, `design-lld-authoring`, `design-mapping-spec`, `design-intake`, `design-integration-patterns`, `design-decomposition`, `logicapps-workflow-new`, `logicapps-workflow-generator`, `governance-skill-learning`, `quality-security-review`, `quality-performance-limits`, `quality-traceability-testing`, `quality-code-review`, `quality-gates`, `quality-documentation`, `platform-cicd-deployment`, `platform-monitoring-operations`, `logicapps-troubleshooting`, `design-migration`

## Next

`the phase skill from ORC-DT-phases`

Machine-readable rules: `assets/rules.json`.

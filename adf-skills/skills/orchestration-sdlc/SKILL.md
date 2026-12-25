---
name: orchestration-sdlc
description: "Master end-to-end delivery workflow for Azure Data Factory - takes a requirement, HLD or LLD to reviewed, validated pipelines. Defines the phases, gates, artifacts and which skill to load at each phase. Use first when the user hands over a design document or asks for a full end-to-end solution, before loading any other skill."
metadata:
  title: "Delivery workflow"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "start"
  profiles: "A,B"
  group: "orchestration"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Delivery workflow

Design, then Gate A (approved design brief), then build, validate, Gate B (review of the build report). Each gate is a short summary, one batch of questions with proposed defaults, and an explicit approval.

## When to use

- The user hands over a BRD, HLD or LLD
- The user asks for a full end-to-end solution

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ORC-01** `mustNot` - Skip a gate, or write pipeline JSON before Gate A is approved.
- **ORC-02** `must` - Run a gate as: a short summary (15 lines at most: produced, decisions, assumed defaults, open questions), all open questions in one batch each with a proposed default, then wait for approval.
- **ORC-03** `must` - On "just build it": mark every unknown ASSUMED-DEFAULT, record it in the artifact, list it prominently in the final summary and continue.
- **ORC-04** `must` - Keep the traceability spine: requirement, LLD step, activity name, test id; keep the ids in the design brief and in test names.
- **ORC-05** `must` - Shared files (global parameters, linked services, datasets) are edited by one agent only when work runs in parallel.
- **ORC-06** `mustNot` - Claim completeness beyond what the validator and the review showed.

## Checklist

- [ ] **ORC-CL-1** Both gates were run
- [ ] **ORC-CL-2** Assumed defaults are listed

## Related skills

`orchestration-lld-build`, `design-intake`, `quality-gates`, `governance-grounding`

Machine-readable rules: `assets/rules.json`.

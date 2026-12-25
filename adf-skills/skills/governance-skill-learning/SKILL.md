---
name: governance-skill-learning
description: "How the skills library learns a new activity, linked service, trigger or pattern for Azure Data Factory. Takes an ADF Studio JSON export or an existing pipeline file, extracts the unknown shapes and proposes catalogue additions through the Skill Change Proposal flow. Use when a build hits a gap (no catalogue entry) and the user can supply an export."
metadata:
  title: "Skill learning"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "learn"
  profiles: "A,B"
  group: "governance"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Skill learning

Learning is a proposal, never a direct edit. Evidence is an ADF Studio export or a working pipeline; documentation alone stays documentedUnverified. Secrets, tenant ids and real URLs are stripped first.

## When to use

- A build reports a gap and the user supplies an ADF JSON export
- Proposing a verified entry from an existing pipeline

## Load first

Read these skills before this one: `governance-skills`, `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LRN-01** `mustNot` - Edit adf-catalog or any rules.json inside a project repository, or promote a learned entry without a Skill Change Proposal reviewed by the skills owner.
- **LRN-02** `mustNot` - Mark an entry verifiedInRepo without a real ADF export or pipeline file as evidence; documentation or memory only is documentedUnverified.
- **LRN-03** `must` - Strip environment values, secrets, tenant and subscription ids and real URLs from the export before it enters a proposal; keep global parameter references and <placeholders>.
- **LRN-04** `must` - Copy type names and property names exactly as exported; never normalise or rename them.
- **LRN-05** `should` - Add one example per learned entry (profile, source evidence) so the generator and reviewers have a verified reference.

## Checklist

- [ ] **LRN-CL-1** Export is sanitised
- [ ] **LRN-CL-2** Tier matches the evidence

## Related skills

`governance-skills`, `governance-grounding`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

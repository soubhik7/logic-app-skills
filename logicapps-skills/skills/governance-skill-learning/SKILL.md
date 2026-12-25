---
name: governance-skill-learning
description: "How the skills library learns a new connector, action, trigger or pattern. Takes a Logic Apps designer Code-view export or an existing workflow.json, extracts the unknown shapes, and proposes catalog additions at the verifiedInRepo tier through the Skill Change Proposal flow. Use when the generator or a build hits a GAP (no catalog entry) and the user can supply a designer export."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Skill Learning (designer export / new connector → catalog)"
  status: "proposed"
  since: "2.0.0"
  phase: "operate"
  source-phase: "learn"
  profiles: "A,B"
  group: "governance"
  legacy-name: "logicapp-skill-learning"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Skill Learning (designer export / new connector → catalog)

Turns a designer export (workflow.json or Code-view snippet) into catalog entry proposals. skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1 extracts unknown triggers/actions/connections, writes proposal files to learning/proposals/; the skills owner reviews and merges. Never edits the catalog in a project repo.

## When to use

- The capability map shows GAP or PARTIAL for a connector operation, trigger or action
- The user pastes a designer Code-view snippet or provides a workflow.json that contains shapes missing from the catalog
- A catalog entry is documentedUnverified and the user has a designer export that proves it

## Not for

- Changing rules or standards (use governance-skills Skill Change Proposal directly)
- Inventing shapes without a designer export or official documentation

## Load first

Read these skills before this one: `governance-skills`, `governance-grounding`.

## Inputs

- A designer export: workflow.json or a Code-view fragment containing the new shape(s)
- Optional: connections.json fragment for the connector
- Optional: screenshot or note of the designer labels (About tab) so labelsVerified can be true

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LRN-01** `mustNot` - Edit logicapps-catalog or any assets/rules.json inside a project repo, or promote a learned entry without a Skill Change Proposal reviewed by the skills owner.
- **LRN-02** `mustNot` - Mark an entry verifiedInRepo without a real designer export or workflow.json as evidence; documentation or memory only is documentedUnverified.
- **LRN-03** `must` - Strip environment values, secrets, tenant/subscription ids and real URLs from the export before it enters a proposal; keep @appsetting() references and <placeholders>.
- **LRN-04** `must` - Copy operationId, serviceProviderId and parameter names exactly as exported; never normalise or rename them.
- **LRN-05** `should` - Add one example per learned entry (profile, source evidence) so the generator and reviewers have a verified reference.

## Procedure

1. **Collect the export. Ask only for what is missing: the workflow.json (or Code-view snippet), the connections.json entry for the connector, and the designer labels if available.**
2. **Run skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1 -ExportPath <file> (user executes). It lists every trigger/action/connection in the export and flags which ids are KNOWN, UPDATE (known but changed shape) or NEW against the catalog.**
3. **Review the proposal JSON with the user: confirm entry id (op.<connector>.<operationId>), title, profiles, and which parameters are required.**
4. **Mark verification: tier=verifiedInRepo; evidence=['designer:<what was exported>', '<workflow name>#<action name>']; labelsVerified=true only when labels were captured.**
5. **Raise the Skill Change Proposal (governance-skills s.4) with the generated files from learning/proposals/. The owner merges into logicapps-catalog/assets/catalog/*.json and regenerates index + manifest.**
6. **Until merged, the generator may use step.kind=raw with the export verbatim; GENERATION-REPORT.md flags it UNVERIFIED and references the proposal id.**

## Outputs

- `learning/proposals/SP-<date>-<slug>.json` - Machine-readable proposal: catalog file, entries to add/update, evidence
- `learning/proposals/SP-<date>-<slug>.md` - Human summary for the owner PR (generated from the JSON proposal)

## Checklist

- [ ] **LRN-CL-1** Export sanitised (no secrets, real URLs, tenant ids)
- [ ] **LRN-CL-2** Each proposed entry has id, kind, title, summary, tags, profiles, verification, skills, about, parameters, codeView
- [ ] **LRN-CL-3** Evidence names the export and workflow#action
- [ ] **LRN-CL-4** Skill Change Proposal raised; skills left unmodified in the project

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - LRN-DT-target Export shape -> catalog file + id scheme
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `connection.*`, `op.*`, `trigger.*`, `action.*`.

## Scripts

- `scripts/Add-SkillKnowledge.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`logicapps-catalog`, `logicapps-workflow-generator`, `orchestration-sdlc`, `logicapps-actions-connector`, `logicapps-triggers`, `logicapps-actions-builtin`

## Next

`governance-skills`, `logicapps-workflow-generator`

Machine-readable rules: `assets/rules.json`.

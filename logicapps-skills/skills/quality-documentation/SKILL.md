---
name: quality-documentation
description: "Produce and maintain the documentation set for a Logic Apps Standard workflow - README flow section (numbered steps, message requirements, logging fields, routing), interface specification, runbook, release notes, handover pack and architecture/ADR index - kept consistent with the Design Brief and the actual workflow.json. Use after building or changing a workflow, and when asked for \"documentation\", \"handover\" or \"release notes\"."
metadata:
  title: "Documentation"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "document"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-documentation"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Documentation

Produce and maintain the documentation set (README flow section, interface spec, runbook, release notes, handover pack, architecture/ADR index) consistent with the Design Brief and the actual workflow.json.

## When to use

- After building or changing a workflow
- When asked for documentation, handover or release notes

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **DOC-01** `must` - Docs describe what the code DOES (verify against workflow.json), not what the design hoped; reference style: the wf-SolacetoMarsSFTP-BillingDocument README section.
- **DOC-02** `must` - Update docs in the same PR as the code; flow behaviour changed -> README changes.
- **DOC-03** `must` - Mermaid diagrams, one per workflow, matching action names.
- **DOC-04** `must` - Secrets: names only, never values; samples synthetic.
- **DOC-05** `must` - Numbering and action names identical to workflow.json; re-read the workflow and tick each README step against an action.
- **DOC-06** `should` - Link, don't copy (mapping spec, runbook).
- **DOC-07** `must` - Handover pack: requirements, HLD, Design Briefs, traceability table, test report, runbook, alert list, provisioning list with owners, open risks, contacts.

## Checklist

- [ ] **DOC-CL-1** README section matches workflow.json
- [ ] **DOC-CL-2** Runbook and release notes updated
- [ ] **DOC-CL-3** No secret values or real data

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - DOC-DT-set Document set
- [references/templates.md](references/templates.md) - DOC-T-readme README flow section; DOC-T-release Release notes

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `finding.F-010`.

## Related skills

`platform-monitoring-operations`, `platform-cicd-deployment`, `quality-traceability-testing`

## Next

`platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

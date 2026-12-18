---
name: design-lld-authoring
description: "Write a Low-Level Design for each Logic Apps Standard workflow from an approved HLD - mermaid flowchart, step-by-step action plan with Logic Apps action types, decision and loop specs, error matrix and config list - in a form that feeds design-intake directly. Use when the user has an HLD/requirements but no LLD, or an LLD that is too vague to build from."
metadata:
  title: "LLD Authoring (HLD -> workflow-level design)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-lld-authoring"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# LLD Authoring (HLD -> workflow-level design)

Write a Low-Level Design per workflow from an approved HLD: mermaid flowchart, step-by-step action plan with Logic Apps action types, decisions, loops, error matrix and config list - feeding design-intake.

## When to use

- The user has an HLD/requirements but no LLD
- The LLD is too vague to build from

## Not for

- An existing usable LLD - go to design-intake and use this skill only to fill gaps

## Load first

Read these skills before this one: `standards-project`.

## Inputs

- approved HLD component (HLD-Cnn)
- requirements

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LLD-01** `must` - Each REQ-id appears in >= 1 action row; each action row cites >= 1 REQ-id (or 'frame').
- **LLD-02** `must` - Every If/Switch has both/all branches and a default; every branch ends in a defined disposition (complete / dead-letter / respond / terminate).
- **LLD-03** `must` - Every external call has timeout, retry policy, and 4xx vs 5xx classification.
- **LLD-04** `must` - No step relies on implicit order; runAfter is stated.
- **LLD-05** `should` - More than ~40 actions or more than 2 independent stages -> split (design-decomposition).
- **LLD-06** `mustNot` - Invent endpoints, field names or secrets; unknown = open question.

## Procedure

1. **Pick one HLD component = one workflow (or parent+children per design-decomposition)**
2. **Draw the flow as mermaid flowchart TD: boxes = business steps, diamonds = decisions, edges labelled, failure edges dashed**
3. **Convert each node to an action: trigger -> triggers; HTTP/Compose/Parse -> builtin-actions; SB/SFTP/Blob/SQL/Cosmos/ADO -> connector-actions; mapping -> transforms; branching -> conditions; iteration -> loops; non-linear -> complex-patterns (P-number). Exact shapes: logicapps-catalog**
4. **Add the mandatory frame: Initialize_variables, Try/Catch (B: Scope-Try/Scope-Catch), logging start/success/error**
5. **Name every action now (Verb_Noun_With_Underscores, <= 80 chars, unique)**
6. **Fill the LLD template; copy into docs/design/<wf>.md as Design Brief sections 3-8**

## Outputs

- `docs/design/<wf>.md` (LLD (= Design Brief sections 3-8)) - 

## Checklist

- [ ] **LLD-CL-1** Flowchart covers every box/arrow incl. failure edges
- [ ] **LLD-CL-2** Action plan rows with type, runAfter, retry, on-failure
- [ ] **LLD-CL-3** Decisions, loops, error matrix, logging fields, configuration filled
- [ ] **LLD-CL-4** Quality bar LLD-01..06 met

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - LLD-T-lld LLD template (per workflow)
- [references/examples.md](references/examples.md) - LLD-EX-mermaid Flowchart (Profile A queue -> SFTP)

## Related skills

`design-hld-architecture`, `design-intake`, `design-mapping-spec`, `design-integration-patterns`, `design-decomposition`, `logicapps-catalog`

## Next

`design-mapping-spec`, `design-intake (gate G3)`

Machine-readable rules: `assets/rules.json`.

---
name: quality-traceability-testing
description: "Prove a built Logic Apps workflow matches its approved design - requirement-to-action traceability check, branch/error-path coverage matrix, SpecFlow integration test authoring using the repo's TestFramework, sample payload sets, and the final completeness review. Use after building a workflow and before declaring it done, especially for complex designs."
metadata:
  title: "Traceability & Testing"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-traceability-and-testing"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Traceability & Testing

Prove a built workflow matches its approved design: requirement-to-action traceability, branch/error-path coverage matrix, SpecFlow tests with the repo's TestFramework, sample payloads, and the completion report.

## When to use

- After building a workflow and before declaring it done, especially for complex designs

## Load first

Read these skills before this one: `standards-project`.

## Inputs

- approved Design Brief (docs/design/<wf>.md)
- built workflow.json

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TST-01** `must` - Any MISSING/DEVIATION is fixed or explicitly accepted by the user.
- **TST-02** `must` - One feature file per workflow; one scenario per matrix row; reuse step definitions before adding.
- **TST-03** `mustNot` - Leave REPLACE_WITH_* placeholders; real resource names come from manifest.yml/settings or are asked.
- **TST-04** `must` - Samples in Features/Samples/<wf>/ are synthetic (no real partner/customer data).
- **TST-05** `must` - Without Azure access: build the tests (dotnet build src/Test/Integration/Integration.sln) and state clearly that execution was not performed.
- **TST-06** `mustNot` - Claim '100% complete' unless the audit shows zero MISSING and the user approved the brief; say what was not verified.

## Procedure

1. **Traceability audit for every Design Brief row (sections 4-7)**
   - named action exists with the stated type
   - runAfter order matches the diagram arrows
   - each decision has both branches and a defined disposition
   - each mapped field appears in Set_SourceData / map / body
   - each error-matrix row has handler, log, disposition, run status
   - each config item exists in all settings files / queue.json / routing
   - evidence register covers every operationId/parameter/function/header; UNVERIFIED items listed
   - reverse check: actions not in the brief -> justify or remove
2. **Static checks: logicapps-validate (0 errors) + manual checklist; diagram arrows vs runAfter edges**
3. **Scenario matrix (TST-DT-matrix) with input file, user properties/headers, expected queue state / Response, target effect, log fields**
4. **SpecFlow tests (src/Test/Integration): follow SampleProcess.feature and TestFramework helpers (ServiceBusHelper, AzureFileShareHelper, WorkflowRunHelper, LogicAppTestManager)**
5. **Completion report (TST-T-report)**

## Contract (capability routing)

- Provides: `artifact:integration-tests`
- Modes: create
- Produces: `Src/test/`

## Checklist

- [ ] **TST-CL-1** Traceability table delivered (both directions)
- [ ] **TST-CL-2** Scenario matrix T1-T11 mapped to tests
- [ ] **TST-CL-3** Tests built; run status stated
- [ ] **TST-CL-4** Completion report delivered

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - TST-DT-matrix Minimum scenario matrix
- [references/templates.md](references/templates.md) - TST-T-trace Traceability table; TST-T-report Completion report
- [references/examples.md](references/examples.md) - TST-EX-feature SpecFlow feature skeleton (Profile A)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`logicapps-unit-testing`, `design-intake`, `logicapps-validate`, `quality-gates`, `governance-grounding`

## Next

`quality-gates`, `quality-documentation`

Machine-readable rules: `assets/rules.json`.

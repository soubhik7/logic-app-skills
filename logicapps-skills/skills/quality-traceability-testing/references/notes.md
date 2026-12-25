<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Traceability & Testing - notes

## 1. Traceability audit (mandatory for complex flows)

7. Confirm the evidence register (Design Brief section 13) covers every operationId/parameter/function/header used and that all `[UNVERIFIED]` items are listed in the completion report.

## 4. SpecFlow tests (src/Test/Integration)

- One feature file per workflow; one scenario per matrix row; step definitions in `StepDefinitions/` (reuse before adding).

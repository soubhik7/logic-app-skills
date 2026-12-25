---
name: adf-unit-testing
description: "How pipeline tests are derived for Azure Data Factory: one test case per activity branch and decision (success, failure, empty input, boundary, retry), written as an input-to-expected-path matrix that can be run with a debug run or a test harness. Use when generating or reviewing the test matrix of a pipeline."
metadata:
  title: "Pipeline unit tests"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Pipeline unit tests

Tests are a matrix: one row per branch or decision of the pipeline, with input, the expected activities that run, the expected ones that are skipped and the expected outcome. Test data never contains real personal data or secrets.

## When to use

- Generating the test matrix of a pipeline
- Reviewing whether the branches of a pipeline are covered

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **UT-01** `mustNot` - Put real personal data, secrets or production connection details into a test case or fixture.
- **UT-02** `must` - Every IfCondition and Switch branch, every Until exit and every failure path has at least one test case.
- **UT-03** `must` - Every test case states input, expected activities that run, expected activities skipped and the expected pipeline outcome.
- **UT-04** `should` - Include the empty-input and boundary case for every Lookup, Filter and ForEach.
- **UT-05** `should` - Include one retry or timeout case for every external activity with an explicit policy.
- **UT-06** `mustNot` - Mark a test as passed without a recorded run or a recorded reason it cannot be run.
- **UT-07** `must` - Test ids are stable (T-001...) so reports and traceability can refer to them.

## Checklist

- [ ] **UT-CL-1** Every branch has a test row
- [ ] **UT-CL-2** Fixtures contain no personal data or secrets

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - UT-DT-matrix Test cases per construct

## Related skills

`adf-conditions`, `adf-loops`, `adf-error-handling`, `quality-gates`, `quality-judging`

Machine-readable rules: `assets/rules.json`.

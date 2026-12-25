---
name: adf-error-handling
description: "How Azure Data Factory pipelines handle failure in this project - an explicit failure path with dependsOn Failed, audit calls for start, success and failure, a Fail activity with message and error code so the run ends failed, and retry policy on external activities. Use for every pipeline and when reviewing failure behaviour."
metadata:
  title: "Error handling"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Error handling

Every pipeline has a failure handler: an activity that runs after a Failed dependency, logs the error and ends in a Fail activity with message and errorCode. Success is not inferred from the absence of an error: the final activity confirms it.

## When to use

- Every pipeline build
- Reviewing what happens when an activity fails

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ERR-01** `must` - Every pipeline has a failure handler: an activity with dependsOn condition Failed that reports the error (rule R3).
- **ERR-02** `must` - Choose the error pattern by profile: pattern.errorHandling.common, .batch or .orchestrator.
- **ERR-03** `must` - End the failure path with a Fail activity that sets message and errorCode so the run is reported as failed.
- **ERR-04** `must` - Capture the error text from the failed activity output with an expression; never swallow it.
- **ERR-05** `should` - Use dependsOn Completed only for cleanup that must always run.
- **ERR-06** `mustNot` - Mask a failure with a Succeeded-only path after an activity that can fail without a handler.

## Checklist

- [ ] **ERR-CL-1** Failure handler exists and ends in Fail
- [ ] **ERR-CL-2** Error text is captured

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `pattern.errorHandling.*`, `pattern.logging.audit`, `action.fail`, `setting.runAfter`, `setting.activityPolicy`.

## Related skills

`standards-logging`, `adf-activities-external`, `adf-loops`, `adf-pipeline-new`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

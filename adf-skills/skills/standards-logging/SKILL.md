---
name: standards-logging
description: "How Azure Data Factory pipelines log in this project - audit calls for start, success and failure through a logging stored procedure or Web call, the correlation id from the pipeline run id, what goes into the audit payload and what never does, and side-branch placement so logging never blocks the main flow. Use for every pipeline and when reviewing logging."
metadata:
  title: "Logging and audit"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "standards"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Logging and audit

Three audit points per pipeline (start, success, failure) with the run id as correlation id. Audit calls are side branches; a failing audit call must not fail the business flow unless the LLD says so. No personal data or secrets in payloads.

## When to use

- Every pipeline build
- Reviewing logging and correlation

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LOG-01** `must` - Log at start, on success and on failure, using pattern.logging.audit.
- **LOG-02** `must` - The correlation id is @pipeline().RunId unless the LLD names a business correlation id; keep the same id at all three audit points.
- **LOG-03** `must` - Name audit activities Audit_<Event>.
- **LOG-04** `mustNot` - Put personal data, secrets or full payloads into an audit message; business ids and counts only.
- **LOG-05** `should` - Include rows read and rows written (Copy output) in the success audit.
- **LOG-14** `must` - Audit calls are side branches: the main flow does not depend on them, and a failed audit call is handled so it cannot mask the real result.

## Checklist

- [ ] **LOG-CL-1** Three audit points exist
- [ ] **LOG-CL-2** No sensitive data in audit payloads

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `pattern.logging.audit`, `standard.logging.correlation`.

## Related skills

`adf-error-handling`, `adf-activities-data`, `standards-shared-assets`, `quality-security-review`

Machine-readable rules: `assets/rules.json`.

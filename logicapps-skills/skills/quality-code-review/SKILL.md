---
name: quality-code-review
description: "Pull-request / self review checklist for Logic Apps Standard changes - workflow.json correctness, runAfter graph, naming, Try/Catch and Service Bus lock coverage, expression null-safety, retry policies, settings parity across 5 environments, secrets, logging contract, XSLT, tests and docs - with a severity-ranked findings report. Use before merge or when asked to review a workflow, diff or PR."
metadata:
  title: "Code Review (Logic Apps)"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "verify"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-code-review"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Code Review (Logic Apps)

Pull-request / self review: workflow.json correctness, runAfter graph, naming, Try/Catch and lock/Response coverage, expression null-safety, retry policies, settings parity, secrets, logging contract, transforms, tests and docs - with a severity-ranked findings report.

## When to use

- Before merge
- When asked to review a workflow, diff or PR

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CR-01** `must` - Cite exact action names and file lines; verify a suspected bug in the JSON before reporting it.
- **CR-02** `mustNot` - Report style the linter or standards don't require.

## Procedure

0. **Run logicapps-validate and paste its result; review the diff, then the touched workflow as a whole; do not rewrite unrelated code**
1. **Intent: change satisfies the cited Design Brief/REQ ids; nothing extra or missing**
2. **Structure: skeleton intact (Initialize_variables top-level, Try/Catch or Scope-Try/Scope-Catch), names Verb_Noun unique <= 80 chars, explicit runAfter, no orphan/unreachable actions, key order, 4-space JSON**
3. **Flow control: complete If/Switch branches; every path settles the SB message exactly once (A) or returns one Response (B); Catch ends Failed/answers the caller; recoverability per error-handling**
4. **Expressions: null-safe, correct @ vs @{}, readable, no magic strings; dates/time zones explicit**
5. **External calls: explicit retry policy, timeouts, status-code handling, no hard-coded URLs/containers, secrets via Key Vault, secureData where needed, no SQL string interpolation**
6. **Loops/parallelism: deliberate concurrency, no shared-variable races, Select/Query preferred, Until limits**
7. **Logging: Received/Delivered/Error markers with business key + correlation id; no PII/payload dumps**
8. **Config parity: every new @appsetting() in all env files (+ Vars tokens); queues/routing/connections updated**
9. **Transforms: referenced map exists; mapping spec matches; escaping/encoding handled**
10. **Tests & docs: scenario per decision/error path; synthetic samples; README/runbook updated; manifest/release notes when releasing**
11. **Security & performance quick pass**

## Checklist

- [ ] **CR-CL-1** Validator result pasted
- [ ] **CR-CL-2** All 11 passes done
- [ ] **CR-CL-3** Findings ranked by severity with fixes
- [ ] **CR-CL-4** Not-verified items stated

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CR-DT-severity Severity
- [references/templates.md](references/templates.md) - CR-T-report Report format

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `finding.*`, `loop.antiPatterns`.

## Related skills

`logicapps-validate`, `quality-security-review`, `quality-performance-limits`, `quality-gates`, `logicapps-catalog`

## Next

`quality-gates`

Machine-readable rules: `assets/rules.json`.

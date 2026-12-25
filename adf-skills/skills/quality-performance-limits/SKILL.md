---
name: quality-performance-limits
description: "Limits and performance guidance to design Azure Data Factory pipelines around - activities per pipeline, parameters, ForEach items and batch count, Lookup size, Web response size, timeouts, concurrency and copy throughput - with the rule to confirm current limits in the official documentation before committing a design. Use when sizing a pipeline or reviewing performance."
metadata:
  title: "Performance and limits"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "review"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Performance and limits

Design below the documented limits and confirm the current numbers in the official Data Factory limits page. Raise parallelism only with evidence of downstream capacity.

## When to use

- Sizing loops, copies and lookups
- A pipeline is slow or hits a limit

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **PERF-01** `must` - Confirm the current limits in the official Data Factory limits documentation before committing a design to one; cite the source and date in the decision.
- **PERF-02** `must` - Raise ForEach batchCount, Copy parallelism or trigger concurrency only with evidence of downstream capacity.
- **PERF-03** `should` - Keep a pipeline below 120 activities (inner activities count) and split into child pipelines before that.
- **PERF-04** `should` - Set activity timeouts to the real job time plus margin; do not keep the 12-hour default.
- **PERF-05** `should` - Filter and project at the source (query, folder, prefix) instead of reading everything and filtering in the pipeline.

## Checklist

- [ ] **PERF-CL-1** Limits were confirmed in the current documentation
- [ ] **PERF-CL-2** Parallelism changes have a recorded reason

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `standard.pipeline.limits`, `setting.activityPolicy`.

## Related skills

`adf-loops`, `adf-activities-data`, `adf-triggers`, `adf-troubleshooting`

Machine-readable rules: `assets/rules.json`.

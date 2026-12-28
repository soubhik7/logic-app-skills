---
name: adf-incremental-load
description: "Patterns for incremental data loads in Azure Data Factory - watermark table, time window from a tumbling window trigger, change detection and paging - with the idempotency rules that make a rerun safe. Use when a requirement says delta, incremental, last run, watermark or window."
metadata:
  title: "Incremental loads"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Incremental loads

Read only what changed since the last successful load, by watermark or window, and write idempotently. Advance the watermark only after the load succeeded.

## When to use

- A requirement says delta, incremental, since last run, watermark, window or paging
- Making a load safe to rerun

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **INC-01** `must` - Choose the pattern by the source: watermark column (pattern.incremental.watermark) or trigger window (pattern.incremental.window).
- **INC-02** `must` - Advance the watermark only after the load succeeded, with a stored procedure or update step that depends on the Copy with Succeeded.
- **INC-03** `must` - The load of one window or watermark range is idempotent: delete-insert, merge or overwrite of the window (rule R7).
- **INC-04** `should` - Take window start and end from trigger expressions, not from utcNow, so reruns and backfills read the same range.
- **INC-05** `mustNot` - Read the watermark and write the next one in the same activity before the data is loaded.
- **INC-06** `must` - A source that cannot give its newest value (OData, REST) loads through staging (pattern.incremental.watermark.staging); the watermark moves only after the target load, and never to null.

## Checklist

- [ ] **INC-CL-1** Rerun of the same range gives the same result
- [ ] **INC-CL-2** Watermark moves only after success

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `pattern.incremental.*`, `trigger.tumblingWindow`, `rule.R7`.

## Related skills

`adf-activities-data`, `adf-triggers`, `adf-expressions`, `adf-error-handling`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

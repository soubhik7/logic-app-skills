---
name: adf-triggers
description: "How to define Azure Data Factory triggers in this project - schedule, tumbling window, storage event (blob events) and custom event triggers - with start time, time zone, max concurrency, retry policy, parameter mapping and the one-trigger-per-pipeline rule. Use when creating or changing a pipeline trigger."
metadata:
  title: "Triggers"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Triggers

Choose the trigger by the need (decision table TRG-DT-choose). Always UTC and an explicit start time; tumbling windows set maxConcurrency and map window start and end to pipeline parameters. Exact shapes: catalogue triggers.json.

## When to use

- Creating or changing a pipeline trigger
- Deciding between schedule, tumbling window and event triggers

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TRG-01** `must` - At most one trigger per pipeline in this project; a pipeline called only by another pipeline has none.
- **TRG-02** `must` - Name triggers TR_<Kind>_<When or What> and reference the pipeline by its exact name.
- **TRG-03** `must` - Pass trigger values to pipeline parameters with the trigger expressions (@trigger().outputs.windowStartTime, @triggerBody()...), never by constants.
- **TRG-04** `must` - Schedule and tumbling window triggers set timeZone (UTC) and startTime.
- **TRG-05** `must` - Tumbling window triggers set maxConcurrency (default 1 when order matters) and a retry policy.
- **TRG-06** `should` - Use a tumbling window for window-driven loads that must not skip or overlap; use a schedule trigger for fixed times.
- **TRG-07** `must` - Event triggers filter by container, path prefix and suffix so unrelated files do not start the pipeline.
- **TRG-08** `mustNot` - Create a trigger in the started state; triggers are deployed stopped and started by the release step.

## Contract (capability routing)

- Provides: `trigger:schedule`, `trigger:tumblingWindow`, `trigger:blobEvent`, `trigger:customEvent`
- Modes: create

## Checklist

- [ ] **TRG-CL-1** One trigger at most, UTC time zone
- [ ] **TRG-CL-2** Window values reach parameters through trigger expressions

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - TRG-DT-choose Which trigger

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `trigger.*`, `standard.naming.triggers`.

## Related skills

`adf-pipeline-new`, `adf-incremental-load`, `adf-error-handling`, `quality-performance-limits`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

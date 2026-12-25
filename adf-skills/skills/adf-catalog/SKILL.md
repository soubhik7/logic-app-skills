---
name: adf-catalog
description: "The machine-readable catalogue of Azure Data Factory building blocks (activities, triggers, linked services, datasets, patterns, expressions, standards) with exact JSON shapes, parameters and evidence tiers. Use when you need the exact JSON of an activity, trigger, linked service or dataset, or the project standard for one."
metadata:
  title: "ADF catalogue - exact shapes"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "reference"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# ADF catalogue - exact shapes

The catalogue is the single source for exact ADF JSON shapes. Every entry has an id, a kind, parameters, a codeView with the JSON and a verification tier. Skills point at entry ids; this skill explains how to read and cite them.

## When to use

- You need the exact JSON of an activity, trigger, linked service or dataset
- You need the project standard behind a rule (naming, layout, limits)
- You add or correct a catalogue entry (learning flow)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CAT-01** `must` - Take an exact shape from the catalogue entry (codeView) and fill its parameters; do not rebuild the JSON from memory.
- **CAT-02** `must` - Cite the entry id (for example action.copy) whenever a step, finding or note relies on a catalogue shape.
- **CAT-03** `mustNot` - Treat an entry whose tier is documentedUnverified or skillGuidance as proven; report it as UNVERIFIED in the build report.
- **CAT-04** `should` - Prefer entries tagged with the profile of the current project (A batch ingestion, B orchestrator).
- **CAT-05** `must` - An entry that is not in the catalogue is not invented: leave a <TODO:...> and raise an open question.

## Checklist

- [ ] **CAT-CL-1** Every action in the pipeline traces to a catalogue entry id or a <TODO:...>
- [ ] **CAT-CL-2** No documentedUnverified entry is presented as verified

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.*`, `trigger.*`, `connection.*`, `dataset.*`, `pattern.*`, `standard.*`.

## Related skills

`governance-grounding`, `adf-pipeline-generator`, `adf-validate`, `governance-skill-learning`

Machine-readable rules: `assets/rules.json`.

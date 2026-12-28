---
name: standards-project
description: "The project standards every Azure Data Factory build follows - profiles (A batch ingestion, B orchestrator), repository layout, naming, parameters and variables, the always-first rules and the ten project rules R1 to R10. Load first for every ADF task; the exact shapes are in the catalogue standards entries."
metadata:
  title: "Project standards"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "start"
  profiles: "A,B"
  group: "standards"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Project standards

Two profiles: A batch ingestion and B orchestrator. One folder per resource type, names by standard, environment values as global parameters, secrets in Key Vault, explicit dependencies, a failure path with audit, and idempotent loads. Details: catalogue standards.json.

## When to use

- Start of every ADF task
- Choosing a profile, name or layout

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **STD-01** `must` - Choose the profile first (standard.profiles) and follow its skeleton.
- **STD-02** `must` - Use the repository layout of standard.layout and the naming standards; a name given in the LLD wins verbatim.
- **STD-03** `mustNot` - Commit secrets, keys, tokens or environment-specific values into any file.
- **STD-04** `must` - Apply the project rules R1 to R10 to every pipeline.
- **STD-05** `must` - Do not rename a published pipeline; triggers and callers reference it.
- **STD-06** `should` - Keep the style of the pipeline you edit (casing, ordering) unless it breaks a rule.
- **STD-07** `must` - Create and evaluate resources in one fixed order: linked service, dataset, trigger, pipeline.

## Checklist

- [ ] **STD-CL-1** Profile chosen and skeleton followed
- [ ] **STD-CL-2** R1 to R10 checked

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `standard.*`, `rule.*`.

## Related skills

`governance-grounding`, `adf-catalog`, `standards-logging`, `adf-pipeline-new`

Machine-readable rules: `assets/rules.json`.

---
name: orchestration-lld-build
description: "Orchestrates building Azure Data Factory pipelines from an LLD: readiness check, solution spec, one pipeline spec per pipeline, Gate A with the design brief, building in plan order, validation after each pipeline and Gate B with the build report. Use when the input is an LLD document and the output is pipeline, trigger, linked service and dataset files."
metadata:
  title: "Build from an LLD"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "generate"
  profiles: "A,B"
  group: "orchestration"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Build from an LLD

Extract a spec from the LLD (decision table LBO-DT-sections), ask about every gap, get Gate A approval, then build one artifact at a time, validate and report at Gate B. Create-only.

## When to use

- The input is an LLD and the output is pipeline files
- Mapping LLD sections to pipeline parts

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LBO-01** `mustNot` - Modify, overwrite or regenerate over an existing pipeline or artifact. This skill is create-only; an existing target is reported as EXISTS and left untouched.
- **LBO-02** `mustNot` - Build any artifact before Gate A is approved (spec, capability map and open questions).
- **LBO-03** `must` - Every artifact carries its LLD reference and every activity the LLD step number; tokens without an LLD source are <TODO:...> or ASSUMED-DEFAULT, never invented.
- **LBO-04** `must` - Route capabilities only from the skill contracts in the catalogue index, not from memory.
- **LBO-05** `must` - Run the validator on every generated pipeline and reach 0 errors before Gate B; report warnings.
- **LBO-06** `must` - Secrets appear only as names (Key Vault secret names, global parameter names); never copy secret values from the LLD into any file.
- **LBO-07** `should` - One solution spec per LLD; record the LLD version and hash so a revised LLD is detected.
- **LBO-08** `should` - Build one artifact at a time in plan order; shared files are edited by one agent only (ORC-05).
- **LBO-09** `must` - Ask the user about every gap before Gate A (existing asset, new asset or stub); never assume an asset exists or invent its contract.
- **LBO-10** `must` - Do not extract a spec while the readiness check reports an open blocker; resolve it with the user first.
- **LBO-11** `must` - Every ASSUMED-DEFAULT item in the Gate A summary has an approval id.
- **LBO-12** `must` - Strip personal data from the LLD before any other stage reads it; never write personal data into specs, decisions, reports or chat.

## Checklist

- [ ] **LBO-CL-1** Gate A was approved before any file was written
- [ ] **LBO-CL-2** Validator reached 0 errors before Gate B

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - LBO-DT-sections How LLD sections map to the build

## Related skills

`orchestration-sdlc`, `design-intake`, `adf-pipeline-generator`, `adf-validate`, `standards-shared-assets`, `quality-gates`

## Next

`quality-gates`

Machine-readable rules: `assets/rules.json`.

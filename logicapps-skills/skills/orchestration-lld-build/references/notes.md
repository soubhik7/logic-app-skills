<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# LLD Build Orchestrator (LLD -> new workflows and artifacts, create mode) - notes

## Extending

To add a new artifact type or capability: add the id to capabilities.json (and the type to solution-spec.schema.json for a new artifact type), give the builder skill a contract { provides, modes, entrypoint? }, run tools/build/New-SkillsCatalogIndex.ps1. The orchestrator picks it up without edits.

## Update mode

Planned separately: inventory existing artifacts into an as-is spec, diff against the to-be spec, change plan gate, builders with mode 'update'. Until then contracts declare modes ['create'] only.

## Relation to orchestration-sdlc

The SDLC orchestrator owns BRD/HLD phases and release/operate; for an LLD input with new workflows it hands Phases 3-6 to this skill.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Grounding (no invention) - notes

## 1. Source hierarchy (highest wins; stop at the first that answers)

2. The repo itself - existing `workflow.json`, `connections.json`, `*settings.json`, maps, `queue.json`, `manifest.yml`, tests. Search before writing (`Grep`/`Glob`); copy shapes from real files.

## 4. Resolving an UNKNOWN or documentedUnverified item

1. Search the repo for an existing use (`Grep operationId`, action type, parameter).

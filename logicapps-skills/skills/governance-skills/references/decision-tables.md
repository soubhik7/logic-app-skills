<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skill Governance (centralized, tamper-resistant, agent-proposed updates) - decision tables

## GOV-DT-protected - Protected (read-only) paths in a project

| path |
|---|
| every synced file: skills/*/ (SKILL.md, references, assets, scripts; not evals), agents, instructions, prompts, hooks |
| skills-manifest.json, .skills-lock.json |
| pipelines/Scripts/Sync-Skills.ps1, the skills-integrity pipeline YAML, CODEOWNERS entries for the above |
| .github/copilot-instructions.md, the VS Code read-only setting |

## GOV-DT-sptypes - When to raise a Skill Change Proposal

| trigger | type |
|---|---|
| Needed pattern/technology/connector not covered by any skill | NEW-SKILL |
| A skill statement contradicts the repo, official docs, the designer export or a working deployment | CORRECTION |
| A documentedUnverified item was verified (designer export / working run) | REGISTRY-PROMOTE |
| A new verified operation/action type/kind to add to the registry | REGISTRY-ADD |
| Validator false positive/negative or missing check | VALIDATOR |
| Same review comment or failure recurs across workflows | AMEND |
| Standard/process improvement | STANDARD |
| A new finding conflicts with an approved skill rule | CONFLICT |

## GOV-DT-lifecycle - Lifecycle

| stage | who |
|---|---|
| Discover | agent |
| Propose | agent |
| Validate (local) | agent |
| Review | skill owners |
| Approve | skill owners |
| Publish (signed tag) | skill owners |
| Distribute (Sync-Skills.ps1 via reviewed PR) | project |
| Monitor / Improve | owners + projects |

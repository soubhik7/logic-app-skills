## Skill Change Proposal
SP id: SP-<yyyymmdd>-<slug>     Type: NEW-SKILL / CORRECTION / REGISTRY-PROMOTE / REGISTRY-ADD / VALIDATOR / AMEND / STANDARD / CONFLICT
Raised by: <agent or person>     Origin project/task: <ref>

### Problem
### Evidence (paths, designer export, doc URL + quote, validator output) - synthetic data only
### Change summary
### Impact (skills referencing this, validator behaviour, migration)

## Author checklist
- [ ] Branch is `proposal/*`; no direct change to `main`
- [ ] Quality bar met (`governance-skills` section 6)
- [ ] `VERSION` bump proposed + `CHANGELOG.md` entry
- [ ] `assets/rules.json` edited (not SKILL.md); `tools/governance/ConvertTo-SkillMd.ps1` re-run
- [ ] `tools/build/New-SkillsCatalogIndex.ps1` and `tools/build/New-SkillsManifest.ps1` re-run; `Test-SkillsLint.ps1`, `Test-SkillsSecurity.ps1` (+ `-SelfTest`) and `tests/hooks/Test-Hooks.ps1` pass
- [ ] `skills-ownership.json` entry (owner + status) and `docs/governance/AUDIT-LOG.md` row added
- [ ] A new eval case reproduces the problem (skill `evals/` or `evals/golden/`) and passes with the change; nothing regresses
- [ ] No secrets / real data / personal names
- [ ] Unverified items are tagged UNVERIFIED (registry `documentedUnverified`), not presented as fact

## Skill owner checklist
- [ ] Evidence reproducible; no contradiction with existing skills
- [ ] No weakening of mandatory rules
- [ ] Semver correct; manifest matches; CI green
- [ ] Conflicts with approved rules resolved explicitly (approved version preserved until this PR merges)
- [ ] Signed tag to be created after merge: v_._._ ; treeHash published in release note

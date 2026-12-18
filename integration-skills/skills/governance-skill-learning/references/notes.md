<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skill Learning (designer export / new connector → catalog) - notes

## Where learning happens

Learning runs in the skills repo (owner side) or produces proposal files in learning/proposals/. Project repos only consume merged, versioned skills.

## Regeneration after merge

After the owner merges catalog additions, run New-SkillsCatalogIndex.ps1 then New-SkillsManifest.ps1 and bump the version in VERSION and CHANGELOG.md.

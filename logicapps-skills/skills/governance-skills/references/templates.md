<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skill Governance (centralized, tamper-resistant, agent-proposed updates) - templates

## GOV-QB - Skill quality bar (authors and reviewers)

```text
Folder logicapp-<topic>; assets/rules.json name field equals folder name; description says what and when to use.
Under ~150 lines, one topic, links to related skills, ends with Next/Checklist.
assets/rules.json is the single source of truth (SKILL.md is rendered from it); update it directly; catalog entries updated when shapes change.
Every JSON/code example traceable to evidence or explicitly marked unverified (and listed in the registry).
No secrets, real partner/customer data, real hostnames, personal names or emails.
Registered in the project-standards skill map, README and skills-ownership.json; VERSION + CHANGELOG bumped; manifest regenerated; lint and Test-SkillsSecurity pass.
Validation example/test for NEW-SKILL / VALIDATOR / REGISTRY changes.
Does not weaken a security/reliability rule (needs an ADR and owner sign-off).
```

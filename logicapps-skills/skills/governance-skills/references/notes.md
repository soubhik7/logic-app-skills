<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skill Governance (centralized, tamper-resistant, agent-proposed updates) - notes

## 4. How to write an SP

6. Submit only if the user asks you to and has permissions: create a branch `proposal/<SP-id>` in the central skills repo (never `main`), commit only the proposed files + regenerated manifest, open a pull request with the SP as description. You cannot approve or merge; skill owners (CODEOWNERS) do. Commands depend on host, e.g. `git clone <central>` -> branch -> push -> `az repos pr create` / `gh pr create`. Confirm the target repo URL with the user; never guess it.

## 5. Provisional mode (task continues while an SP is pending)

- After the owners publish a new version, the project bumps the pin via a reviewed PR (`Sync-Skills.ps1 -Ref vX.Y.Z`); only then does the element become verified.

## 6. Skill quality bar (for authors and reviewers)

- `assets/rules.json` is authoritative; all rule/guidance changes go into it directly; `logicapps-catalog` entries updated when shapes change; `index.json` regenerated (tools/build/New-SkillsCatalogIndex.ps1).

- Registered in `standards-project` skill map, `README.md` and `skills-ownership.json` (owner + status); version bumped in `VERSION` + `CHANGELOG.md`; `tools/build/New-SkillsManifest.ps1` re-run; lint and `tools/governance/Test-SkillsSecurity.ps1` pass.

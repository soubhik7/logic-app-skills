<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Skills catalog (JSON) - notes

## Entry shape (designer tabs)

Every entry has `id`, `kind`, `title`, `summary`, `tags`, `profiles` (`A` Mars EDI, `B` StarterKit), `verification` {`tier`, `evidence`, `designerEvidence?`, `verifyBeforeUse?`, `notes?`}, `skills`, `related`. Trigger/action/operation entries add:

Tiers match `governance-grounding/assets/verified-registry.json`: `verifiedInRepo`, `coreWdl`, `documentedUnverified` (report as UNVERIFIED), `skillGuidance` (rules/patterns). `about.labelsVerified=false` means designer display strings were not captured - use them only as search hints.

## Id scheme

`trigger.*`, `action.*`, `connection.*`, `op.<connector>.<operationId>`, `endpoint.*`, `setting.*`, `cond.op.*`, `cond.pattern.*`, `loop.*`, `expr.syntax.*`, `expr.fn.*`, `expr.pattern.*`, `expr.pitfall.*`, `pattern.*`, `standard.*`, `rule.R*`, `config.*`, `appsetting.*`, `finding.F-*`. In `assets/rules.json`, `catalogRefs` may end with `*` (prefix match).

## Query recipes

Or `Grep` for `"id": "<id>"` and read the surrounding lines.

## How to use it

2. Copy `codeView` / `examples` as the starting shape; apply `standards`, fill `required` configuration, respect `settings.projectDefaults`.

3. Anything with tier `documentedUnverified` or `verifyBeforeUse: true` follows `governance-grounding` section 4 and is reported as UNVERIFIED.

4. Cite the entry id in the Design Brief evidence register (`[SKILL logicapps-catalog <id>]`) next to the original evidence it lists.

## Maintenance (skill owners)

- Regenerate `index.json` with `tools/build/New-SkillsCatalogIndex.ps1`, then the manifest (`tools/build/New-SkillsManifest.ps1`).

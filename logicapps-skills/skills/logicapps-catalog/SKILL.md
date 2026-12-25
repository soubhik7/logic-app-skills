---
name: logicapps-catalog
description: "Machine-readable JSON knowledge base for every Logic Apps Standard skill - one entry per trigger, action, connector operation, connection, designer setting, condition operator/pattern, loop pattern, expression function/syntax/pattern/pitfall, design pattern, standard/rule, configuration file, app setting and repo finding, each with About / Parameters / Settings / Code view (exact workflow.json), standards, required configuration and verification evidence; plus an assets/rules.json in every skill folder. Use when you need the exact JSON shape, designer settings, operationId, parameters, expression signature, setting name or rule for something, or want to filter skills/entries by id, kind, tag, profile or evidence tier. Also use to check a token's verification tier and evidence before citing it in a Design Brief."
metadata:
  title: "Skills catalog (JSON)"
  status: "proposed"
  since: "1.3.0"
  phase: "build"
  source-phase: "reference"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-catalog"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Skills catalog (JSON)

Machine-readable JSON knowledge base for all Logic Apps skills: catalog entries per trigger, action, connector operation, connection, setting, condition, loop pattern, expression, pattern, standard, configuration, app setting and finding (designer tabs About / Parameters / Settings / Code view + standards, required config, evidence), plus a assets/rules.json per skill.

## When to use

- Need the exact JSON shape, designer settings, operationId, parameters or expression signature
- Filtering skills or entries by id, kind, tag, profile or evidence tier
- Citing evidence for a token in the Design Brief

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CAT-01** `must` - Look entries up by id/kind/tag instead of recalling shapes from memory; copy codeView/examples and apply standards and required configuration.
- **CAT-02** `must` - Respect verification.tier and verifyBeforeUse: documentedUnverified or verifyBeforeUse items follow governance-grounding section 4 and are reported as UNVERIFIED.
- **CAT-03** `info` - about.labelsVerified=false: designer display strings were not captured; use them only as search hints.
- **CAT-04** `must` - Since 3.0.0 SKILL.md is rendered from assets/rules.json (Agent Skills spec); assets/rules.json is the single source of truth; report contradictions as Skill Change Proposals.
- **CAT-05** `must` - Maintainers: update assets/rules.json content and description when guidance changes, keep ids unique and references resolvable, mirror registry tiers, regenerate index.json then the manifest.
- **CAT-06** `must` - Findings describe repo state: set status fixed/accepted when resolved; never delete history.

## Outputs

- `logicapps-catalog/assets/index.json` (index.json) - 
- `logicapps-catalog/assets/catalog/*.json` (catalog files) - 
- `logicapps-catalog/schema/*.json` (schemas) - 

## Checklist

- [ ] **CAT-CL-1** Entry found by id/kind/tag, not recalled from memory
- [ ] **CAT-CL-2** Tier and verifyBeforeUse respected; UNVERIFIED items reported
- [ ] **CAT-CL-3** required configuration added (settings in all env files, connections, RBAC)
- [ ] **CAT-CL-4** Evidence register cites the entry id

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CAT-DT-files Which file
- [references/examples.md](references/examples.md) - CAT-EX-ps PowerShell lookup; CAT-EX-jq jq lookup
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `trigger.*`, `action.*`, `op.*`, `setting.*`, `cond.*`, `loop.*`, `expr.*`, `pattern.*`, `standard.*`, `rule.*`, `config.*`, `appsetting.*`, `finding.*`.

## Related skills

`governance-grounding`, `governance-skills`, `logicapps-validate`

## Next

`the topic skill named in the entry's skills field`

Machine-readable rules: `assets/rules.json`.

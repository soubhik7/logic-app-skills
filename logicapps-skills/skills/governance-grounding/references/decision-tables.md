<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Grounding (no invention) - decision tables

## GRD-DT-sources - Source hierarchy (highest wins; stop at the first that answers)

| rank | source | use |
|---|---|---|
| 1 | User statement / approved Design Brief / LLD text / answered questions.json row (status answered or assumed) | names, rules, limits, endpoints - quote, use verbatim; an answered clarification question is as authoritative as the LLD itself once recorded |
| 2 | The repo itself | existing workflow.json, connections.json, settings, maps, queue.json, manifest.yml, tests - search before writing, copy shapes |
| 3 | Central skills (incl. logicapps-catalog) | curated patterns; unverified items are not evidence |
| 4 | Official documentation fetched in this session | only if actually retrieved; cite URL + date |
| 5 | Designer export | authoritative way to get exact property names (scratch workflow, synthetic values) |
| 6 | none of the above | UNKNOWN - ask, do not guess |

## GRD-DT-tiers - Evidence tiers (verified-registry.json)

| tier | meaning | use |
|---|---|---|
| verifiedInRepo | seen in a real workflow of a reference repo | use freely, copy the repo shape |
| coreWdl | standard Workflow Definition Language action/trigger type | use; parameters per docs/skills |
| documentedUnverified | in docs/skills but never seen in repo/designer export | only after resolving (procedure GRD-P-resolve); else mark UNVERIFIED |
| unknown | not in the registry | do not use; validator errors on unknown action types |

## GRD-DT-tags - Evidence tags used in text and tables

| tag |
|---|
| [LLD] |
| [REPO file:line] |
| [SKILL name] |
| [DOC url] |
| [DESIGNER-EXPORT] |
| [ANSWER Qn] |
| [ASSUMED-DEFAULT] |
| [UNVERIFIED] |

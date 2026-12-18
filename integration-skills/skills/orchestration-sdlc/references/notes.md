<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App SDLC Orchestrator (BRD / HLD / LLD -> production) - notes

## Step 0 (mandatory, before triage)

4. Inspect before generating: list existing workflows, shared child flows, maps, settings keys and connections (`Glob src/LogicApp/`, or the StarterKit `logicapp/` folder) and pick the reference workflow to copy from (per profile, `standards-project`).

## Capability map (before Phase 4, part of the Design Brief)

Status = COVERED (skill + verified evidence) / PARTIAL (skill exists, element `documentedUnverified`) / GAP (no skill). For PARTIAL/GAP: search the skills (`Grep`) and the repo, then fetched official docs; if still uncovered raise a Skill Change Proposal (`governance-skills` s.4) and continue in provisional mode. Discovery never becomes a standard by itself.

## Phases, artifacts, gates

| 4 | Build | `logicapps-workflow-new` -> triggers / loops / conditions / builtin-actions / connector-actions / expressions / transforms / error-handling / logging / settings-connections (+ `logicapps-catalog` for exact shapes) | `src/LogicApp/wf-*` | each workflow passes `logicapps-validate` |

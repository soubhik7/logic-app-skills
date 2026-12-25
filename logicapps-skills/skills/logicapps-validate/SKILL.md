---
name: logicapps-validate
description: "Validate (lint) Logic App workflows, settings and connections before committing - runs the bundled PowerShell linter (runAfter graph incl. cycles and disconnected/ambiguous scope starts - B-412, duplicate names, undefined variables/app settings/connections, Http retry and hard-coded URLs, Try/Catch presence, trigger concurrency gate, XSLT map existence, settings parity across 5 environments, forbidden platform settings, evidence-registry UNVERIFIED/UNKNOWN warnings) plus a manual review checklist. Exit 0 = clean, 1 = errors: fix every error and report it with file, action and corrected snippet; never silence a check or override the execution policy. Use after every workflow or settings change, before any commit or PR, or when asked to lint, check or verify a Logic App project or explain a validator ERROR/WARN."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Validate"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-validate"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Validate

Validate workflows, settings and connections before committing with the bundled PowerShell linter (runAfter graph, names, variables, settings, connections, Http rules, Try/Catch incl. HTTP-profile variants, evidence registry) plus a manual review checklist.

## When to use

- After every workflow or settings change
- Before any commit or PR

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **VAL-01** `mustNot` - Silence the linter by deleting checks, editing the registry, or adding a registry entry without evidence (raise a proposal instead).
- **VAL-02** `must` - Report each error with file, action name and the corrected snippet; rerun until clean.
- **VAL-03** `must` - If a rule is wrong for a legitimate case, say so to the user and explain.

## Procedure

1. **Run: powershell -NoProfile -File .github/skills/logicapps-validate/scripts/validate-logicapp.ps1 [-Root src/LogicApp | -Root StarterKitLogicAppAutomationLayer/logicapp]; without -Root the script falls back to a logicapp folder containing host.json**
2. **Exit 0 = no errors; 1 = errors. Fix all errors; judge warnings; list every UNVERIFIED/UNKNOWN warning in the final report**
3. **If the execution policy blocks the script: report it, mark dependent quality gates Blocked - never override the policy**
4. **Walk the manual checklist (the linter can't see these)**

## Contract (capability routing)

- Provides: `check:workflow-lint`
- Modes: create
- Entrypoint: `logicapps-validate/scripts/validate-logicapp.ps1`

## Checklist

- [ ] **VAL-CL-1** Every Service Bus path ends in Complete or Dead-letter (A)
- [ ] **VAL-CL-2** Complete happens only after the side effect succeeded (A)
- [ ] **VAL-CL-3** Business actions chain from business predecessors, never from a logger
- [ ] **VAL-CL-4** Logger payload keys unchanged
- [ ] **VAL-CL-5** Non-prod Key Vault URIs not copied into Prod/Stage/DR (and vice versa)
- [ ] **VAL-CL-6** Env-specific values really differ per env
- [ ] **VAL-CL-7** README section and SpecFlow feature updated
- [ ] **VAL-CL-8** No secrets, tokens, SAS URLs, connection strings, real partner data in the diff
- [ ] **VAL-CL-9** Trigger concurrency 1-30 on Service Bus/Recurrence (validator), <= host.json max; queue lock duration > worst-case run time
- [ ] **VAL-CL-10** Catch of every HTTP workflow reaches the caller and its runAfter includes FAILED
- [ ] **VAL-CL-11** Profile B: every connector used (sql, AzureCosmosDB, AzureBlob-2, visualstudioteamservices) has a connections.json entry
- [ ] **VAL-CL-12** Opened once in the VS Code designer; local run uses a git-ignored local.settings.json

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - VAL-DT-errors Errors; VAL-DT-warnings Warnings

## Scripts

- `scripts/validate-logicapp.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`governance-grounding`, `quality-code-review`, `quality-gates`, `governance-skills`

## Next

`quality-code-review`, `quality-gates`

Machine-readable rules: `assets/rules.json`.

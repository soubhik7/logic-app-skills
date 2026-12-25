---
name: standards-project
description: "Mandatory project standards for any Azure Logic Apps Standard work in this repo (folder layout, naming, workflow.json skeleton, app-setting rules, what never to hard-code). Read FIRST before creating or editing any workflow, then load the topic skill you need (triggers, loops, conditions, builtin actions, connectors, expressions, error handling, logging, transforms, settings)."
metadata:
  title: "Logic App Project Standards (Mars EDI / AIS + StarterKit)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "start"
  profiles: "A,B"
  group: "standards"
  legacy-name: "logicapp-project-standards"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Logic App Project Standards (Mars EDI / AIS + StarterKit)

Mandatory standards for any Logic Apps Standard work: application profiles, folder layout, naming, workflow.json skeleton, app-setting rules, what never to hard-code, standards overrides, and the skill map. Read FIRST, then load the topic skill.

## When to use

- Before creating or editing any workflow, settings, connection, map, test or doc
- To find which topic skill covers a need (skill map)
- To decide whether Profile A (Mars EDI) or Profile B (StarterKit) rules apply

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **STD-01** `must` - Run the skills integrity check before work; stop and report on failure. _(applies to every task)_
- **STD-02** `must` - Load governance-grounding: no invented operationIds, parameters, names, endpoints, secrets or limits; every non-trivial token needs evidence.
- **STD-03** `mustNot` - Modify the skills folder, verified-registry.json, the validator, lock/manifest, sync script, integrity pipeline or Copilot instructions (R11).
- **STD-04** `must` - Identify the application profile (A Mars EDI, B StarterKit) before copying patterns; ask when unsure.
- **STD-05** `must` - No hard-coded environment values: use @appsetting('Name') and add the setting to all five env files (R1).
- **STD-06** `must` - No secrets in the repo: Key Vault references only (R2).
- **STD-07** `must` - Every workflow = Try + Catch scopes (B: Scope-Try/Scope-Catch) + start/success/error logging to the sink named in the Design Brief (R3). Profile B logs nowhere today: treat as an open question.
- **STD-08** `must` - Every Service Bus peek-lock message is completed or dead-lettered on every path (R4). _(profile A)_
- **STD-09** `must` - Use ?[...] null-safe access and coalesce(...) for trigger, HTTP and array data (R5).
- **STD-10** `must` - Every Http action sets an explicit retryPolicy (logger none; business fixed 5 x PT10S). Profile B: decide per action, keep retries on idempotent reads, record the decision (R6).
- **STD-11** `must` - Logger failures never break the business flow: Handle_Logger_Function_Error-* Compose 'Terminator', excluded from Catch's filter (R7). _(profile A)_
- **STD-12** `must` - Explicit runAfter on every action ({} only for the first) (R8).
- **STD-13** `should` - 4-space workflow.json, 2-space *settings.json; keys type, inputs, runAfter, runtimeConfiguration (R9).
- **STD-14** `must` - Run logicapps-validate after any change; update README when flow behaviour changed (R10).
- **STD-15** `must` - kind is stateful unless the user explicitly asks for stateless: run history is needed to trace dead-lettered messages (the reference builds' stateless *-sys workflows are an exception, not the rule).
- **STD-16** `must` - InitializeVariable only at the top level; declare all variables up front.
- **STD-17** `must` - Action names Verb_Noun_With_Underscores, unique across the workflow, <= 80 chars, no . ' ".
- **STD-18** `must` - Standards override order: security/reliability never bend > explicit approved Design Brief/LLD > project default (ASSUMED-DEFAULT) > contradiction of a mandatory rule becomes a question + decision D-n.
- **STD-19** `must` - Names supplied by the LLD are used verbatim; placeholders (<env>, <region>, <instance>) are resolved from manifest.yml or asked.
- **STD-20** `must` - When adding a setting/queue/route touch: all settings files, Vars tokens (if tokenised), queue.json x5 (queue), routing-data.json (routing), README.
- **STD-21** `should` - Workflow names follow wf-<Source>To<Target>-<Entity>-<Action> (e.g. wf-FMToSB-PurchaseOrder-Publish) unless the LLD names the workflow (STD-19).
- **STD-22** `should` - Resource and secret names when the LLD gives none (company naming conventions; STD-19 first): Azure resources <type>-<app>-<env>-<region>-<instance> (types logic, func, st, sb, evhns, apim, appi, log, rg, kv, ia; env np | test | prod; region eu2 primary, cus DR; app segment <= 14 chars; Logic App name <= 32); Key Vault secrets <asset>-<caller-asset>-<purpose> (caller part optional, asset <= 20, purpose lowercase <= 30); storage containers <asset>-<purpose> (lowercase, <= 63); topics sbt-<asset>-<purpose>. Queue names and their environment suffix: CFG-02. The architect signs off the asset name.

## Checklist

- [ ] **STD-CL-1** Integrity check ran; skills version noted
- [ ] **STD-CL-2** Profile identified (A/B)
- [ ] **STD-CL-3** No literals for env values; no secrets
- [ ] **STD-CL-4** Try/Catch + logging + runAfter + retry policies in place
- [ ] **STD-CL-5** Validator run; README updated if behaviour changed

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - STD-DT-skillmap Skill map (need -> skill); STD-DT-profiles Profiles A vs B (details: catalog standard.profiles)
- [references/templates.md](references/templates.md) - STD-T-skeletonA workflow.json skeleton (Profile A) - catalog standard.skeleton.profileA
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `standard.*`, `rule.*`, `config.connectionsJson`, `config.hostJson`.

## Related skills

`governance-grounding`, `governance-skills`, `logicapps-catalog`, `orchestration-sdlc`

## Next

`governance-grounding`, `the topic skill from the skill map`, `logicapps-catalog for exact shapes`

Machine-readable rules: `assets/rules.json`.

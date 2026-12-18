<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App Project Standards (Mars EDI / AIS + StarterKit) - notes

## Logic App Project Standards (Mars EDI / AIS + StarterKit)

| Settings | `*settings.json` per env + KV | `local.settings.json.sample` documents keys; camelCase prefixed names (`leanix…`, `sk…`) |

## Standards overrides (when the LLD says something different)

The naming examples (`wf-SolacetoMarsSFTP-*`, `sbq-petcenrichscxwhmprc-*`, `logic-PetcEnrichScxwhmPrc-*`) and the Common Azure Logger belong to the reference project. Resolve conflicts in this order:

2. Explicit statement in the approved Design Brief / LLD / user message wins over a project *default* (logging sink e.g. a direct Datadog intake call decided in the Brief -> `standards-logging-datadog` - an LLD that only says 'Datadog' means the Common Logger; batch trigger -> `logicapps-triggers` 1b; resource and workflow names taken from the LLD such as `wf-solace-mgnto-matl-pr`, `sbq-mgntopetcslsys-matl`, `logic-MgntoPetcSlsSys-<env>-<region>-<instance>`; Liquid instead of XSLT).

## Non-negotiable rules

1. No hard-coded environment values (URLs, queue names, keys, hosts, region, server names). Use `@appsetting('Name')` and add the setting to all five env files (`Dev/QA/Stage/Prod/DR settings.json`).

3. Every workflow = `Try` scope + `Catch` scope (Profile B: `Scope-Try` / `Scope-Catch`) + logging calls (start, success, error) to the sink the Design Brief names (default Common Azure Logger, which forwards to Datadog; a direct Datadog call only by explicit decision, per `standards-logging-datadog`). See `logicapps-error-handling`, `standards-logging`. Profile B workflows currently log nowhere except run history; treat that as an open question in the Design Brief, not as the standard.

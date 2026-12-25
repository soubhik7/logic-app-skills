---
name: standards-logging-datadog
description: "Direct Datadog sink (exception) - send workflow log/error events straight to the Datadog Logs HTTP intake instead of the Common Azure Logger, keeping the project's Try/Catch structure, correlation ids, severity and failure isolation. Covers payload shape, API key handling, tags, settings and retry/failure rules. Use ONLY when the approved Design Brief explicitly decides a direct Datadog call. An LLD that just says 'logged in Datadog' means the Common Logger (standards-logging), which forwards to Datadog."
metadata:
  title: "Logging to Datadog (sink override)"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "standards"
  legacy-name: "logicapp-logging-datadog"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Logging to Datadog (sink override)

Exception: direct calls to the Datadog Logs intake instead of the Common Logger, only when the Design Brief decides it. 'Logged in Datadog' in an LLD = Common Logger (standards-logging).

## When to use

- The approved Design Brief explicitly decides direct Datadog intake calls (no Common Logger) and records the decision (D-n)

## Load first

Read these skills before this one: `standards-project`, `standards-logging`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **DDG-01** `must` - An LLD saying logs/errors go to Datadog means the Common Azure Logger via APIM (loggerApimURL), which forwards to Datadog - use standards-logging, not this skill (company standard; all P2F and SF reference builds do this). Use this skill only when the approved Design Brief explicitly decides a direct Datadog intake call; record it as a numbered decision and do not add Common Logger calls as well unless the Brief says both.
- **DDG-02** `must` - Same log points (Received, Delivered, Error where required; 'errors only' if the LLD says so), same SourceData/LoggingData variables, same correlation id, same Catch structure.
- **DDG-03** `must` - A logging failure never fails the business flow: isolate with Handle_Datadog_Error-<Stage> Compose 'Terminator' (runAfter FAILED/TIMEDOUT), excluded from Catch's error filter.
- **DDG-04** `must` - Verify the intake URL for your Datadog site (https://http-intake.logs.<site>/api/v2/logs) and the field names against Datadog docs; the body is a JSON array of events.
- **DDG-05** `must` - status info / warn / error; keep payloads flat and small (~1 MB per event, 5 MB per request - verify); no full message bodies, no PII/secrets.
- **DDG-06** `should` - Prefer calling Datadog through APIM / a shared logging endpoint if the platform hides API keys there (ask); a direct call needs datadogApiKey as a Key Vault reference and secured inputs.
- **DDG-07** `must` - Settings in all env files: datadogLogsUrl, datadogApiKey, environment, LogicAppName.
- **DDG-08** `must` - retryPolicy none so a Datadog outage never stalls processing.
- **DDG-09** `should` - Batch/Foreach: log failures per item from the item's Catch scope plus one batch summary (received, succeeded, failed, dead-lettered); no per-item success logs unless required.
- **DDG-10** `info` - Datadog dashboards/monitors are provisioned outside the repo - list as an operations dependency.

## Contract (capability routing)

- Provides: `pattern:logging-datadog`
- Modes: create

## Checklist

- [ ] **DDG-CL-1** Sink decision recorded in the Design Brief
- [ ] **DDG-CL-2** Isolation handler after every Datadog call
- [ ] **DDG-CL-3** API key in Key Vault; inputs secured
- [ ] **DDG-CL-4** Tests DDG-T1..T4 in the scenario matrix

## References

Open only the file you need:

- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `pattern.logging.datadog`, `endpoint.datadogLogsIntake`, `appsetting.datadogFamily`, `setting.secureData`.

## Related skills

`logicapps-error-handling`, `quality-security-review`, `platform-monitoring-operations`, `logicapps-catalog`

## Next

`platform-monitoring-operations`

Machine-readable rules: `assets/rules.json`.

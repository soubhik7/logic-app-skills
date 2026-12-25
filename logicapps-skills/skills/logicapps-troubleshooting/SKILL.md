---
name: logicapps-troubleshooting
description: "Diagnose and fix failing or misbehaving Logic Apps Standard workflows - systematic triage from symptom (trigger not firing, run failed, wrong output, duplicates, stuck/locked messages, expression errors, HTTP 4xx/5xx, SFTP/Service Bus/Key Vault errors, designer vs JSON problems) to root cause: collect the error text, run id, action name, timestamp and environment; decide code vs environment by comparing settings, connections, queue names, Key Vault secrets and RBAC with a working environment; reproduce with a minimal synthetic payload; apply the fix in every environment file and verify it with the validator and tests. Use whenever the user reports a Logic App error, a failed run, or unexpected behaviour."
metadata:
  title: "Troubleshooting"
  status: "approved"
  since: "1.0.0"
  phase: "operate"
  source-phase: "operate"
  profiles: "A,B"
  group: "logicapps"
  legacy-name: "logicapp-troubleshooting"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Troubleshooting

Diagnose and fix failing or misbehaving workflows: triage from symptom to root cause and a fix verified by validator and tests. Work from evidence (error text, run id, action, timestamp, environment).

## When to use

- The user reports an error, a failed run, or unexpected behaviour

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TRB-01** `must` - Ask for error text, run id, action name, timestamp and environment in one message when absent.
- **TRB-02** `must` - Smallest change that fixes the root cause; don't refactor while firefighting.
- **TRB-03** `must` - Settings fixes change all env files + Vars.
- **TRB-04** `must` - After the fix: validate, add/adjust a test scenario, update runbook Known errors, reprocess affected messages deliberately.
- **TRB-05** `must` - Report: symptom, evidence, root cause, fix, verification done, what could not be verified.
- **TRB-06** `must` - No Azure/run-history access: say so, ask for the failed action's redacted inputs/outputs/error, reason only from that.

## Procedure

1. **Code or environment? Compare with a working env: settings, connections, queue names, Key Vault secrets, RBAC**
2. **Where did it fail? The first failed action (not Catch/Terminate); read inputs/outputs/error.code/message; Catch shows the filtered errors**
3. **Static check: logicapps-validate**
4. **Reproduce with a minimal synthetic payload from the run**
5. **Fix at root, add a regression scenario, validate, document in release notes**

## Checklist

- [ ] **TRB-CL-1** Evidence collected (run id, action, error)
- [ ] **TRB-CL-2** Root cause identified, not a symptom
- [ ] **TRB-CL-3** Fix validated with a regression scenario
- [ ] **TRB-CL-4** Report includes not-verified items

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - TRB-DT-symptoms Symptom -> check first

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `expr.pitfall.*`, `finding.*`.

## Related skills

`logicapps-validate`, `logicapps-expressions`, `platform-monitoring-operations`, `quality-code-review`, `logicapps-catalog`

## Next

`platform-monitoring-operations`

Machine-readable rules: `assets/rules.json`.

---
name: quality-security-review
description: "Security design and review checklist for Azure Logic Apps Standard integrations - managed identity vs keys, Key Vault references, RBAC least privilege, APIM subscription keys, HTTP trigger auth (SAS/OAuth/IP restrictions), network isolation (VNet, private endpoints), secure inputs/outputs and run-history redaction, PII in logs, SFTP key handling, input validation, supply chain. Use during HLD, before merge, and whenever a new system, secret, endpoint or data class is introduced."
metadata:
  title: "Security Review"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "review"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-security-review"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Security Review

Security design and review checklist: managed identity vs keys, Key Vault references, RBAC least privilege, APIM keys, HTTP trigger auth, network isolation, secure inputs/outputs, PII in logs, SFTP keys, input validation, SQL injection, supply chain.

## When to use

- During HLD
- Before merge
- Whenever a new system, secret, endpoint or data class is introduced

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SEC-01** `must` - Baseline: project-standards rules 1-2 (no hard-coded env values, no secrets in repo).
- **SEC-02** `must` - High = secret exposure, anonymous inbound, over-broad RBAC, PII in logs, SQL injection; High findings block gate G4.
- **SEC-03** `must` - Fix in the owning skill (settings-connections, logging, triggers, connector-actions); re-run logicapps-validate.
- **SEC-04** `must` - High: a SharePoint connector (managed or built-in) without an approved architecture exception DEC, or Graph access with a tenant-wide Sites.* permission instead of Sites.Selected (CON-15).
- **SEC-05** `must` - High: a platform runtime setting (CFG-13: AzureWebJobsStorage, WEBSITE_CONTENT*, FUNCTIONS_*, APP_KIND, Application Insights keys, log-level or sampling overrides) in a deployed settings file, Vars token file or IaC app-settings block.

## Outputs

- `Design Brief section 12 or the PR` (Findings table) - 

## Checklist

- [ ] **SEC-CL-1** Every SEC-DT-checklist row marked PASS/FAIL/N/A with evidence
- [ ] **SEC-CL-2** No open High findings
- [ ] **SEC-CL-3** Provisioning list includes secrets, RBAC, firewall
- [ ] **SEC-CL-4** No SharePoint connector without an exception DEC; no platform runtime settings deployed (SEC-04, SEC-05)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - SEC-DT-checklist Checklist (mark PASS / FAIL / N/A with evidence)
- [references/templates.md](references/templates.md) - SEC-T-findings Findings format

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `rule.R1`, `rule.R2`, `config.keyVaultReference`, `config.rbac`, `config.apimNamedValues`, `setting.secureData`, `finding.F-005`, `finding.F-006`, `finding.F-019`.

## Related skills

`logicapps-settings-connections`, `standards-logging`, `logicapps-triggers`, `logicapps-http-api`, `quality-gates`, `logicapps-catalog`

## Next

`quality-performance-limits`, `quality-code-review`

Machine-readable rules: `assets/rules.json`.

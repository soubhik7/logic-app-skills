---
name: quality-security-review
description: "Security review checklist for Azure Data Factory pipelines - secrets and Key Vault, managed identity, secure input and output on activities, least privilege, public endpoints, private networking and logging of sensitive data - with a findings table format. Use before Gate B or when a pipeline handles credentials, tokens or personal data."
metadata:
  title: "Security review"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "review"
  profiles: "A,B"
  group: "quality"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Security review

Look for secrets in files, literal credentials in activities, tokens in run logs, broad access and personal data in audit payloads. Report findings with severity, location and fix.

## When to use

- Before Gate B
- A pipeline handles credentials, tokens or personal data

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SEC-01** `must` - No secret, key, token or connection string with a key in any file; credentials come from Key Vault or managed identity.
- **SEC-02** `must` - Activities that handle tokens or secrets set secureInput and secureOutput.
- **SEC-03** `should` - Managed identities and Key Vault access use least privilege (get on secrets, not full control).
- **SEC-04** `must` - Audit and error messages never contain personal data or secrets beyond business ids.
- **SEC-05** `should` - Prefer private endpoints or managed virtual network integration runtime when the LLD requires private access.

## Checklist

- [ ] **SEC-CL-1** Findings table written with severity and fix

## Related skills

`adf-linked-services`, `adf-activities-external`, `quality-code-review`, `quality-gates`

Machine-readable rules: `assets/rules.json`.

---
name: standards-shared-assets
description: "Registry of shared Azure Data Factory assets (shared pipelines, linked services, datasets, stored procedures, notification endpoints) and the rules for reusing them - ask before assuming an asset exists, record user answers as proposals, never record secrets. Use when a build needs a capability that a shared asset may already provide."
metadata:
  title: "Shared assets"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "reference"
  profiles: "A,B"
  group: "standards"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Shared assets

Reuse an approved shared asset before building a new one. An asset that is not registered is a gap and is resolved by the user: existing, new or stub. Registry entries hold names only, never secrets.

## When to use

- A build needs logging, notification or another shared capability
- Recording a shared asset the user told you about

## Load first

Read these skills before this one: `governance-grounding`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SA-01** `mustNot` - Record a secret value, key, password, certificate, connection string or token in an asset entry, proposal or intake file; names of global parameters and Key Vault secrets only.
- **SA-02** `mustNot` - Assume an asset exists or invent its endpoint or contract; a gap is resolved only by the user's answer (existing, new or stub).
- **SA-03** `must` - Capture user answers as a proposal; the registry file changes only in the central skills repository.
- **SA-04** `must` - User-provided assets enter as proposed and are reported as PARTIAL or UNVERIFIED until the skill owners approve them.
- **SA-05** `should` - Prefer reusing an approved asset over building a new artifact for the same capability.

## Checklist

- [ ] **SA-CL-1** Every gap has a user answer
- [ ] **SA-CL-2** No secret in any asset entry

## Related skills

`governance-grounding`, `orchestration-lld-build`, `adf-shared-pipeline`, `standards-logging`

Machine-readable rules: `assets/rules.json`.

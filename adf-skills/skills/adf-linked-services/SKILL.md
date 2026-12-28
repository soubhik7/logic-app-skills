---
name: adf-linked-services
description: "Rules for Azure Data Factory linked services, datasets and global parameters - managed identity first, Key Vault references for secrets, parameterised datasets, environment values through global parameters and no secrets in the repository. Use when defining connections to data stores, APIs and Key Vault."
metadata:
  title: "Linked services and datasets"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Linked services and datasets

Linked services authenticate with managed identity or Key Vault references and carry no environment name. Datasets are parameterised and reference a linked service. Environment values are global parameters or deployment overrides.

## When to use

- Creating or reviewing a linked service or dataset
- Deciding how credentials and environment values are provided

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LS-01** `must` - Prefer managed identity; otherwise reference a Key Vault secret (AzureKeyVaultSecret) for every credential (rule R2).
- **LS-02** `mustNot` - Store a key, password, SAS token or connection string containing a key in any file of the project.
- **LS-03** `must` - Name linked services LS_<System> without the environment; the environment value is a global parameter or a deployment override (rule R1).
- **LS-04** `must` - A Key Vault linked service exists before any linked service references a secret from it.
- **LS-05** `should` - Parameterise datasets (container, folder, file, table, schema) so one dataset serves many activities.
- **LS-06** `must` - Self-hosted integration runtime is named only when the LLD requires private network access; otherwise use the auto-resolve runtime.
- **LS-07** `must` - Keep the server check on: encrypt mandatory, trustServerCertificate false, server certificate and host key validation not skipped.

## Contract (capability routing)

- Provides: `connection:linkedService`, `connection:dataset`
- Modes: create

## Checklist

- [ ] **LS-CL-1** No secret value anywhere
- [ ] **LS-CL-2** Environment values are global parameters

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `connection.*`, `dataset.*`, `config.*`, `standard.naming.linkedServices`, `standard.naming.datasets`.

## Related skills

`adf-activities-external`, `adf-activities-data`, `standards-shared-assets`, `quality-security-review`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

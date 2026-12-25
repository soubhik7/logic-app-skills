---
name: adf-activities-external
description: "Rules for Azure Data Factory activities that call outside the factory - Web, Web Hook, Azure Function, Databricks and Synapse notebooks - covering URL from parameters, managed identity or Key Vault for credentials, status code handling, timeout and retry. Use when adding or reviewing calls to REST APIs, functions or notebooks."
metadata:
  title: "External call activities"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "adf"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# External call activities

External calls take the base URL from a global parameter, authenticate with managed identity or a Key Vault secret, set timeout and retry, and treat status codes explicitly. Response size is limited to 4 MB.

## When to use

- Adding a Web, Web Hook, Azure Function or notebook activity
- Calling a REST API with authentication

## Load first

Read these skills before this one: `standards-project`, `adf-linked-services`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **ACT-04** `must` - The url of a Web activity is built from a global or pipeline parameter, never a hard-coded host (rule R1).
- **ACT-05** `mustNot` - Put a secret into a header, body or authentication password as a literal; use managed identity or read the secret from Key Vault with secure input and output.
- **ACT-15** `must` - Set secureInput and secureOutput on any activity that handles a token or secret so it does not appear in run logs.
- **ACT-16** `must` - Handle the failure and non-2xx outcome explicitly; a Web activity fails the pipeline on a non-success code unless handled.
- **ACT-17** `should` - Keep Web responses under 4 MB; page or filter on the server side.
- **ACT-18** `should` - Use Web Hook only for callbacks that really complete asynchronously, and set its timeout.

## Contract (capability routing)

- Provides: `action:webActivity`, `action:webHook`, `action:azureFunction`, `action:databricksNotebook`, `action:synapseNotebook`
- Modes: create

## Checklist

- [ ] **ACT-CL-5** URL from parameters; credentials from managed identity or Key Vault
- [ ] **ACT-CL-6** Secure input/output set where tokens are used

## Catalogue entries

Exact shapes live in skill `adf-catalog` (assets/catalog/*.json): `action.webActivity`, `action.webHook`, `action.azureFunction`, `action.databricksNotebook`, `action.synapseNotebook`, `connection.restService`, `pattern.tokens.keyVault`.

## Related skills

`adf-linked-services`, `adf-error-handling`, `adf-expressions`, `quality-security-review`, `adf-catalog`

Machine-readable rules: `assets/rules.json`.

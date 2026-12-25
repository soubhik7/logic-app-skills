---
name: apim-api-design
description: "Build the Azure API Management API that exposes a Logic App Standard HTTP Request workflow to a consumer: one Swagger 2.0 file per environment, an API-level policy and one policy file per operation (from apim-policies), the named-value list per environment (Key Vault backed for secrets and the trigger sig), APIM_Config.json and APIM_Operations.json for the release pipeline, and the manual steps (named values, product, subscription). Use when the LLD or HLD exposes an API through APIM (artifact:apim-api). Create mode only."
metadata:
  title: "APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config)"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "apim"
  legacy-name: "logicapp-apim-api"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config)

LLD operations + request workflows -> Swagger x5 environments -> policies per operation (apim-policies) -> APIM_Operations.json with NamedValues -> consistency check (operations, policies, named values, trigger names) -> list of manual APIM steps. Names only, never secret values.

## When to use

- The LLD exposes an API to a consumer through APIM (an APIM row in the integration component table, an API URL in the connectivity section)
- A solution spec contains an artifact of type apim-api (called from orchestration-lld-build)
- An existing Logic App with a Request trigger needs a new APIM front door

## Not for

- Changing an API that already exists in APIM (update mode is not available; report EXISTS and raise a skill proposal)
- Policy XML details only: apim-policies
- Calling an existing APIM API from a workflow (HTTP action to a shared asset): standards-shared-assets
- Deploying APIM (az apim, ARM, release pipeline execution): platform-cicd-deployment

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`, `apim-policies`.

## Inputs

- LLD sections: integration components (APIM API name), connectivity per environment (APIM host, Logic App base URL names), operations, authentication, volumetrics
- The Logic App workflows behind the API (workflow folder name and exact Request trigger name, method, request schema)
- Gap-intake answers for artifact:apim-api (APIM instance, operations, backend, consumer auth, product)
- Existing APIM folder next to the Logic App project, if any (inspected first)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **APIMA-01** `mustNot` - Write a secret value into any APIM file: no trigger sig, subscription key, client secret, password or token. Secret named values carry keyvaultflag Y and a Key Vault secret NAME; sig values are never copied from a callback URL.
  - Why: These files are committed and promoted; the callback URL sig grants unauthenticated invoke rights on the workflow
- **APIMA-02** `mustNot` - Overwrite or regenerate over an existing Swagger, policy or pipeline file. Create mode only; an existing target is reported as EXISTS and left untouched.
- **APIMA-03** `must` - One APIM API per solution, one operation per workflow; operationId, API name, named values and policy files follow the naming of the reference repo (API = short asset name, named values prefixed with it).
- **APIMA-04** `must` - Produce Swagger and APIM_Operations.json for all five environments (DEV, QA, STAGE, PROD, DR); environments differ only in host and named-value contents. Unknown environment values are <TODO:...>.
- **APIMA-05** `must` - Every operation has an OAuth/JWT policy and a subscription requirement unless the LLD states the API is public; record that statement as the LLD reference.
- **APIMA-06** `must` - Run the consistency check APIM-DT-check and fix every failure before reporting; XML must load with [xml].
- **APIMA-07** `must` - Every field and value comes from an LLD section (lldRefs) or the gap-intake answers; otherwise <TODO:...> or ASSUMED-DEFAULT. APIM host names and client ids shown as xxxxxxxx in an LLD stay <TODO:...>.
- **APIMA-08** `should` - Restrict the Logic App to APIM traffic (access restriction / private endpoint) and list it under manual steps; the Logic App must not be reachable with the sig alone from the internet.
- **APIMA-09** `should` - Return 202 with a correlation id from POST operations that hand off to a queue; return the same x-correlation-id the caller sent or generate one.
- **APIMA-10** `info` - No deterministic generator tool exists for APIM yet (contract has no entrypoint). The skill is followed manually; a New-ApimFromSpec.ps1 tool is a follow-up skill proposal.

## Procedure

0. **Preflight: inspect <logicapp project folder>/../APIM. Existing Swagger, policy or APIM_Operations.json for the same API name -> stop for that file and report EXISTS (APIMA-02). Load governance-grounding: every concrete token comes from the LLD or is <TODO:...>**
1. **Operation list: for each LLD operation choose operationId (see naming), verb, path, required/optional query parameters or JSON body, success and error codes, and the workflow folder + exact trigger name that serves it. Use APIM-DT-operation to pick the guard. Missing contract fields -> openQuestions, not invented**
2. **Swagger: build once (APIM-T-swagger), then write one file per environment changing only host. info.title = short asset name; basePath = /<short asset name>; schemes https; security definitions for subscription key header and query**
3. **Policies: write commonPolicyFile.xml and one policy per operation by loading apim-policies (APIM-DT-order). Fill guard lists, trigger name, wf-folder, consumer and scope named-value names** - skill `apim-policies`
4. **Named values: list every {{name}} used by the policies (APIM-DT-named-values). For each environment give the value only when the LLD provides it (host names, sizes, rate limits); otherwise <TODO:value>. Secret and sig named values: keyvaultflag Y and a Key Vault secret NAME, never the value**
5. **Pipeline config: write APIM_Config.json and APIM_Operations.json per environment (APIM-T-operations)**
6. **Consistency check (APIM-DT-check): operationIds vs policy files vs APIM_Operations.json; every {{named value}} in XML exists in NamedValues of every environment; XML is well formed ([xml] load); trigger names equal the workflow.json trigger names; no literal secret (APIMA-01)**
7. **Write APIM/APIM-MANUAL-STEPS.md: create named values, link Key Vault secrets (sig per workflow), add the API to the product, issue the subscription to the consumer, restrict the Logic App to APIM traffic. Hand over to quality-security-review and quality-traceability-testing**

## Outputs

- `APIM/Swagger/<ENV>/<ShortAssetName>.json` - Swagger 2.0, five environments (DEV, QA, STAGE, PROD, DR); only host differs
- `APIM/Policies/commonPolicyFile.xml` - API-level size and rate limit (APIM-T-common)
- `APIM/Policies/<operationId>.xml` - One policy per operation (guard, JWT, scope, backend, rewrite)
- `APIM/Pipeline/<ENV>/APIM_Config.json` - Swagger folder and products per environment (move to pipelines/Utilities/APIM/<ENV>/ when the repo is assembled; layout UNVERIFIED until compared with the platform pipeline)
- `APIM/Pipeline/<ENV>/APIM_Operations.json` - APIName, SubscriptionRequired, commonPolicyFile, operations[], NamedValues[] with keyvaultflag
- `APIM/APIM-MANUAL-STEPS.md` - What a person must create or link in APIM (named values, Key Vault references, product, subscription key)

## Contract (capability routing)

- Provides: `artifact:apim-api`
- Modes: create
- Produces: `APIM/Swagger/<ENV>/`, `APIM/Policies/`, `APIM/Pipeline/<ENV>/`

## Checklist

- [ ] **APIMA-CL-1** Existing APIM files inspected; nothing overwritten
- [ ] **APIMA-CL-2** Swagger x5, commonPolicyFile.xml, one policy per operation, APIM_Config/Operations x5 written
- [ ] **APIMA-CL-3** APIM-DT-check passed; policies are well formed
- [ ] **APIMA-CL-4** No secret value anywhere; sig named values are Key Vault backed
- [ ] **APIMA-CL-5** APIM-MANUAL-STEPS.md written; TODO and ASSUMED-DEFAULT items listed in the build report

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - APIM-DT-operation Operation shape -> guard and policy; APIM-DT-named-values Named values per API; APIM-DT-check Consistency check before Gate B
- [references/templates.md](references/templates.md) - APIM-T-swagger Swagger 2.0 skeleton (one file per environment, only host differs); APIM-T-operations APIM_Operations.json and APIM_Config.json per environment
- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Related skills

`apim-policies`, `logicapps-http-api`, `logicapps-sync-proxy`, `logicapps-triggers`, `logicapps-settings-connections`, `quality-security-review`, `platform-cicd-deployment`, `orchestration-lld-build`, `standards-shared-assets`, `quality-traceability-testing`

## Next

`quality-security-review`, `quality-traceability-testing`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

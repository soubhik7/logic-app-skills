---
name: governance-grounding
description: "Anti-hallucination protocol for every Logic Apps task - source-of-truth hierarchy, evidence tiers (verified-in-repo, core WDL, documented-unverified, unknown), never-invent list (operationIds, parameters, endpoints, names, secrets, limits, expression functions), how to resolve unknowns, evidence register and final self-check. Load immediately after standards-project and keep applying it for the whole task, especially when generating workflow.json, settings, connections, maps or tests from an LLD/description."
compatibility: "Requires PowerShell 7+ (pwsh)"
metadata:
  title: "Grounding (no invention)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "governance"
  profiles: "A,B"
  group: "governance"
  legacy-name: "logicapp-grounding"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Grounding (no invention)

Anti-hallucination protocol: source-of-truth hierarchy, evidence tiers, never-invent list, how to resolve unknowns, evidence register and final self-check. Applies for the whole task.

## When to use

- Immediately after standards-project
- Whenever generating workflow.json, settings, connections, maps or tests from an LLD/description
- Whenever a token (operationId, parameter, function, endpoint, name, limit) has no source yet

## Load first

Read these skills before this one: `standards-project`.

## Inputs

- LLD / Design Brief
- repo files
- verified-registry.json
- fetched docs
- designer exports
- docs/integrations/<id>/questions.json (answered/assumed rows are evidence, B-202)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **GRD-01** `mustNot` - Produce from memory: operationIds and their parameters; serviceProviderIds; connection parameter names; action/trigger property names beyond verified shapes; expression function names/signatures; Liquid filters/casing; XSLT extension functions; REST endpoints, headers, scopes, URLs; queue/topic/secret/app-setting names the LLD didn't state; payload field names; limits and quotas; Azure resource names/regions/SKUs; RBAC role names for a specific resource; SAP/Magento/Datadog API shapes; person/team/owner names.
- **GRD-02** `may` - Derive names by a documented standard (e.g. <Entity>-SourceQueue) - show the rule.
- **GRD-03** `must` - Keep LLD placeholders (<env>, <region>, <instance>) as placeholders until a value source (manifest/user) exists.
- **GRD-04** `mustNot` - Fabricate secrets, hosts, URLs, client ids, ServerName, partner ids, SFTP paths or queue properties; use the repo token style (#{Name}#) or a user-confirmed Key Vault reference name and list it under Provisioning required.
- **GRD-05** `must` - Tests and samples use synthetic data only, labelled synthetic.
- **GRD-06** `must` - Every action in workflow.json maps to a Design Brief row and every non-trivial token to an evidence tag.
- **GRD-07** `mustNot` - 'Fix' the validator, registry or skills to make a task pass.
- **GRD-08** `must` - Read before write; re-read the LLD after drafting; one source of names (copy from the LLD); small steps with validation after each workflow.
- **GRD-09** `must` - Say 'I don't know / not verified' instead of a plausible guess.
- **GRD-10** `must` - Knowledge gaps: continue in provisional mode (UNVERIFIED) and propose the change via governance-skills; never edit skills inline.
- **GRD-11** `must` - A value that came from an answered clarification question (design-lld-readiness questions.json row, status answered or assumed) is grounded evidence, not invention: tag it [ANSWER Qn] in the evidence register, citing the question id; never re-derive or silently re-guess a value the user already answered (B-202).
- **GRD-12** `must` - Before Gate B run skills/governance-grounding/scripts/Test-LiteralProvenance.ps1 -Project <logic app folder> -Lld <LLD> [-Questions questions.json] [-Spec solution/workflow spec] -Strict: every folder, app-setting, map, connection and non-secret setting value must trace to the LLD, an answered question (ANSWER Qn), a skill/catalog entry or the spec; anything reported INVENTED is fixed (cite its source) or replaced with <TODO:...> and listed in the BUILD-REPORT (B-410).
- **GRD-13** `mustNot` - Treat a field name, header name, parameter name or algorithm step named in the LLD's running prose (not only inside a code span or a JSON sample) as unknown and replace it with <TODO:...>. GRD-DT-sources rank 1 covers prose, not just code: if the LLD sentence names the literal (e.g. 'calls the Smart Router API with sellerGln and billToGln', 'splits x-custom-value on _') that literal is grounded evidence [LLD] and must be transcribed exactly. <TODO:...> is reserved for what the LLD genuinely never states (GRD-09 applies there, not here). A placeholder used where the LLD already gave the answer is itself an invention (it discards a known fact) and is a GRD-CL-3/GRD-CL-4 failure.
- **GRD-14** `must` - When the LLD narrative is genuinely silent on something a prose statement does not resolve (e.g. which split segment of x-custom-value is sellerGln vs billToGln), search the target repo for an existing workflow that already implements the same step (GRD-P-resolve-1, GRD-DT-sources rank 2) before asking the user or writing <TODO:...>; a shape already deployed/verified in the repo outranks a guess and outranks a fresh question when it is retrievable.

## Procedure

GRD-P-resolve-1. **Search the repo for an existing use (operationId, action type, parameter)**
GRD-P-resolve-2. **Ask the user (batched): add the action in the designer on a scratch workflow and paste the JSON, or name an existing workflow that does it**
GRD-P-resolve-3. **If documentation retrieval is available, fetch the exact page, copy the shape, cite it in the evidence register**
GRD-P-resolve-4. **Still unresolved: build the rest; leave a placeholder Compose named TODO_UNVERIFIED_<what> with the intended behaviour; list it as UNVERIFIED; never present it as done**
GRD-P-resolve-5. **When it becomes verified (designer export, working deployment), raise a skill proposal to promote it**

## Outputs

- `Design Brief section 13` (Evidence register) - 

## Checklist

- [ ] **GRD-CL-1** logicapps-validate ran: 0 errors; every WARN fixed or listed
- [ ] **GRD-CL-2** No documentedUnverified/unknown element used silently - each is in the report as UNVERIFIED with what is needed to verify
- [ ] **GRD-CL-3** Grep for TODO, REPLACE_WITH, TBD, lorem, example.com, xxx in changed files: none unexplained
- [ ] **GRD-CL-4** Every name from the LLD appears verbatim; no invented names/endpoints/secrets
- [ ] **GRD-CL-8** No <TODO:...> stands in for a field/header/parameter name or algorithm the LLD prose already states (GRD-13) - grep the LLD for the term before marking it TODO
- [ ] **GRD-CL-5** Evidence register complete; assumptions list matches the code
- [ ] **GRD-CL-6** README/runbook claims verified against the final workflow.json
- [ ] **GRD-CL-7** Report states what was NOT run (deploy, runtime tests, designer open)

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - GRD-DT-sources Source hierarchy (highest wins; stop at the first that answers); GRD-DT-tiers Evidence tiers (verified-registry.json); GRD-DT-tags Evidence tags used in text and tables
- [references/templates.md](references/templates.md) - GRD-T-register Evidence register (Design Brief section 13)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `rule.R11`.

## Scripts

- `scripts/Test-LiteralProvenance.ps1` (run with `pwsh -NoProfile -File`)

## Related skills

`governance-skills`, `logicapps-validate`, `quality-gates`, `logicapps-catalog`, `design-lld-readiness`

## Next

`governance-skills`, `topic skills`

Machine-readable rules: `assets/rules.json`.

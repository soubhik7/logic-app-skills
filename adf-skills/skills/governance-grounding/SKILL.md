---
name: governance-grounding
description: "Anti-hallucination protocol for every Azure Data Factory task - source-of-truth hierarchy, evidence tiers (verified in repo, core, documented but unverified, unknown), the never-invent list (activity types, property names, expression functions, endpoints, names, secrets, limits), how to resolve unknowns and the final self-check. Load right after standards-project and keep applying it for the whole task."
metadata:
  title: "Grounding protocol"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "governance"
  profiles: "A,B"
  group: "governance"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Grounding protocol

Never produce from memory what the catalogue, the verified registry or the LLD does not state. Unknown means a <TODO:...> and an open question. Anything that rests on an unverified element is labelled UNVERIFIED.

## When to use

- At the start of every generation, review or answer
- Whenever a value, name or shape is not in the LLD or the catalogue

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **GRD-01** `mustNot` - Produce from memory: activity types and their typeProperties beyond catalogue shapes; expression function names or signatures; linked service types and properties; REST endpoints, headers, scopes and URLs; pipeline, dataset, container, table, secret or global parameter names the LLD did not state; payload field names; limits and quotas; Azure resource names, regions or SKUs; person or team names.
- **GRD-02** `may` - Derive names by a documented standard (for example PL_<Domain>_<Verb>_<Entity>) and show the rule you applied.
- **GRD-03** `must` - Keep LLD placeholders (<env>, <region>, <instance>) as placeholders until a value source exists.
- **GRD-04** `mustNot` - Fabricate secrets, hosts, URLs, client ids, server names, storage account names or paths; use a global parameter, a Key Vault secret name confirmed by the user, or a <TODO:...>, and list it under provisioning required.
- **GRD-05** `must` - Tests and samples use synthetic data only, labelled synthetic.
- **GRD-06** `must` - Every activity maps to an LLD step and every non-trivial value to an evidence tag.
- **GRD-07** `mustNot` - Change the validator, the registry or the skills to make a task pass.
- **GRD-08** `must` - Read before write; re-read the LLD after drafting; one source of names (copy from the LLD); validate in small steps.
- **GRD-09** `must` - Say "I do not know / not verified" instead of giving a plausible guess.
- **GRD-10** `must` - Knowledge gaps: continue in provisional mode (UNVERIFIED) and propose the change through governance-skills; never edit skills inline.
- **GRD-11** `must` - A value that came from an answered clarification question is grounded evidence; tag it [ANSWER Qn] and never re-derive or silently re-guess it.

## Checklist

- [ ] **GRD-CL-1** Every value has a source or is a TODO
- [ ] **GRD-CL-2** UNVERIFIED items are listed in the report

## Related skills

`governance-skills`, `governance-skill-learning`, `adf-catalog`, `quality-gates`

Machine-readable rules: `assets/rules.json`.

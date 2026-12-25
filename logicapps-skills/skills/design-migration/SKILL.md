---
name: design-migration
description: "Plan and execute migration of an existing integration (BizTalk orchestrations/maps/ports, SSIS, MuleSoft, Boomi, Azure Functions glue, Consumption Logic Apps, scripts) to Azure Logic Apps Standard - inventory, concept mapping, gap analysis, strangler/parallel-run cut-over, and conversion of artifacts into requirements and a Design Brief. Use when the source of truth is an existing implementation rather than a BRD."
metadata:
  title: "Migration to Logic Apps Standard"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "special"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-migration"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Migration to Logic Apps Standard

Plan and execute migration from BizTalk, SSIS, MuleSoft, Boomi, Function glue, Consumption Logic Apps or scripts: inventory, concept mapping, gap analysis, requirements from observed behaviour, equivalence proof, strangler/parallel-run cut-over.

## When to use

- The source of truth is an existing implementation rather than a BRD

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **MIG-01** `mustNot` - Transliterate line by line; treat the legacy system as a source of requirements and follow the orchestrator from Phase 1.
- **MIG-02** `must` - Every quirk consumers depend on is captured and decided (KEEP/FIX/DROP) with sign-off.
- **MIG-03** `must` - Store recorded input/output pairs as test fixtures (synthetic or approved data only).

## Procedure

1. **Inventory per legacy interface: name, receive location, protocol, schedule/volume, transformations, routing, error handling, dependencies, owners, last change, who actually uses it (retire dead ones); real samples and failure history**
2. **Concept mapping (MIG-DT-concepts)**
3. **Gap analysis: transactions/ordered delivery, large batch, custom adapters, WCF, MSMQ, AS2/EDI, long-running correlation -> pattern/alternative + ADR; flag B2B needs early**
4. **Convert to requirements from OBSERVED behaviour (incl. quirks consumers depend on), each quirk KEEP / FIX / DROP with sign-off; then HLD -> LLD -> mapping using migrated maps as baseline**
5. **Prove equivalence: replay recorded inputs and diff outputs field-level (ignore agreed differences); compare volumes, failure rates, latency over a representative week; shadow/parallel run until diffs are explained**
6. **Cut-over: strangler routing by partner/entity/percentage; legacy fallback; go/no-go criteria, freeze window, rollback (re-point source, drain queues); decommission after an agreed stable period**

## Outputs

- `Inventory sheet, mapping/gap table, requirements, ADRs, equivalence test results, cut-over & rollback plan, decommission checklist` - 

## Checklist

- [ ] **MIG-CL-1** Inventory complete incl. actual users
- [ ] **MIG-CL-2** Gaps with ADRs
- [ ] **MIG-CL-3** Equivalence proven (diffs explained)
- [ ] **MIG-CL-4** Cut-over and rollback plan approved

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - MIG-DT-concepts Concept mapping
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`orchestration-sdlc`, `design-requirements-analysis`, `logicapps-transforms`, `design-decomposition`, `design-integration-patterns`

## Next

`orchestration-sdlc (Phase 1)`

Machine-readable rules: `assets/rules.json`.

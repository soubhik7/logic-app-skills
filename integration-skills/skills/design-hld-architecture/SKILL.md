---
name: design-hld-architecture
description: "Produce or review a High-Level Design for an Azure Logic Apps Standard integration - context diagram, component and integration-style choice (queue, topic, HTTP, batch, file), platform fit (Logic Apps vs Functions vs Data Factory vs Event Grid), reuse of existing Smart Router/Logger/APIM, sequence diagram, environment topology, NFR mapping and Architecture Decision Records. Use after requirements are confirmed, or when the user supplies an HLD to validate."
metadata:
  title: "HLD / Architecture"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "hld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-hld-architecture"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# HLD / Architecture

Produce or review a High-Level Design: context diagram, component and integration-style choices, platform fit, reuse of shared services, sequence diagram, environment topology, NFR mapping and ADRs.

## When to use

- After requirements are confirmed (Phase 2)
- When the user supplies an HLD to validate (list gaps instead of rewriting)

## Load first

Read these skills before this one: `standards-project`.

## Inputs

- docs/requirements/<feature>.md

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **HLDA-01** `must` - Use fenced mermaid blocks (flowchart LR, sequenceDiagram) so diagrams stay in the repo.
- **HLDA-02** `must` - Every REQ/NFR maps to a component or decision (none orphaned).
- **HLDA-03** `must` - Every hop states protocol, auth, retry, failure disposition and idempotency.
- **HLDA-04** `must` - Reuse shared components (Logger, APIM, Smart Router, Key Vault, Service Bus namespace) - name them, do not re-invent.
- **HLDA-05** `must` - Resource names follow project standards / manifest.yml; new resources listed for provisioning.
- **HLDA-06** `must` - Limits sanity check done (quality-performance-limits); DR behaviour stated.
- **HLDA-07** `must` - Gate G2: present context diagram + component table + ADR list + open questions; wait for approval.

## Outputs

- `docs/architecture/<feature>-hld.md` (HLD) - 
- `docs/architecture/adr/ADR-nnn-*.md` (ADRs) - 

## Checklist

- [ ] **HLDA-CL-1** Every REQ/NFR mapped
- [ ] **HLDA-CL-2** Every hop: protocol, auth, retry, failure disposition, idempotency
- [ ] **HLDA-CL-3** Shared components reused and named
- [ ] **HLDA-CL-4** Limits and DR checked; ADRs written

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - HLDA-DT-decisions Decision guide (record each as an ADR)
- [references/templates.md](references/templates.md) - HLDA-T-hld HLD template

## Related skills

`design-requirements-analysis`, `design-lld-authoring`, `quality-security-review`, `quality-performance-limits`, `design-decomposition`

## Next

`design-lld-authoring`, `quality-security-review (early threat pass)`

Machine-readable rules: `assets/rules.json`.

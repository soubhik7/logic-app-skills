---
name: design-intake
description: "Turn an LLD diagram, discussion notes, meeting transcript, or spec document into an approved, unambiguous design-to-action table BEFORE writing any Logic App JSON. Covers extraction checklist, gap/assumption questions, the Design Brief template, and the approval gate. Use first for any non-trivial or complex workflow request, or whenever the requirement comes from a diagram or document."
metadata:
  title: "Design Intake (LLD / discussion / docs -> Design Brief)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-design-intake"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Design Intake (LLD / discussion / docs -> Design Brief)

Turn an LLD diagram, notes, transcript or spec into an approved, unambiguous design-to-action table (Design Brief) BEFORE writing any workflow JSON: extraction checklist, gap questions, template, approval gate.

## When to use

- Any non-trivial or complex workflow request
- Requirements that come from a diagram or document
- Gate G3 of the orchestrator

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **DIN-01** `mustNot` - Write workflow JSON until the Design Brief is approved by the user.
- **DIN-02** `must` - Every LLD box/arrow appears in section 4 or is marked out of scope with a reason.
- **DIN-03** `must` - Every action name in the table is the exact name used in workflow.json.
- **DIN-04** `must` - Keep the brief in the repo; it is the traceability anchor.
- **DIN-05** `mustNot` - Invent systems, endpoints, field names or secret names; unknown = question.
- **DIN-06** `must` - Input is a BRD or HLD -> run requirements-analysis, hld-architecture and lld-authoring first; field mappings -> mapping-spec.

## Procedure

1. **Collect every source**
   - list each input and its authority (LLD image/PDF/drawio/Visio, specs, notes, samples, mapping sheets, existing workflows)
   - conflicts: later/more specific/explicitly approved wins AND goes to the user as a question
   - read images/PDFs fully (boxes, arrow labels, swimlanes, notes, legend); re-read after drafting
1b. **Reading a system-landscape diagram (inventory first)**
   - Logic App icons with a wf-... label = one workflow each; box title = Logic App resource name
   - arrows: colour/direction, protocol label (HTTPS, OAuth2.0, ASB Publishing, Okta), endpoints; double-headed = sync request/response
   - map/document icons beside a workflow (liquid-...-map) = transform files in Artifacts/Maps, name verbatim
   - modules (e.g. Token Caching Module with wf-token-caching) = child workflows/shared components
   - queues/topics/APIs/APIM between shapes = triggers/targets; exact names and <env>/<region>/<instance> placeholders
   - shapes outside the Logic App boundary = external dependencies: list under Dependencies/Provisioning with owner
   - failure arrows/notes = error design; classify in-scope vs external
   - pair each workflow with the narrative; ask where they disagree (worked example: examples/magento-petc-slsae-landscape.md)
2. **Extract (write UNKNOWN instead of guessing)**
   - purpose & business entity, volume, frequency, latency, ordering
   - systems/participants with protocol and auth
   - trigger: type, entity name, message shape, sender
   - steps in order with input/output/system
   - decision points: condition in business terms, both branches, default
   - loops: what is iterated, per-item vs batch, partial-failure policy
   - parallelism / fan-out / joins
   - data mapping: fields, transforms, defaults, formats, code lists
   - correlation: business id, correlation id source, log fields
   - error handling per step: recoverable vs non-recoverable, retry, DLQ, alert, compensation
   - idempotency/duplicates
   - non-functional: SLA, payload size, concurrency, security, PII, retention
   - environments & config: per-env values, Key Vault names
   - acceptance criteria / test scenarios
3. **Ask about gaps in ONE message, grouped, each with a proposed default**
   - diamond with one labelled exit
   - arrow without protocol/operation
   - no failure path drawn (state the default)
   - missing field mapping
   - unclear sync vs async or who settles the message
   - ambiguous ordering/parallelism
   - do NOT ask what standards decide (naming, Try/Catch, logging, retries, settings)
4. **Produce the Design Brief (template DIN-T-brief)**
5. **Approval gate: show summary + table + open questions; wait for explicit approval; 'just build it' -> ASSUMED-DEFAULT listed prominently**

## Outputs

- `docs/design/<workflow-name>.md` (Design Brief) - 

## Checklist

- [ ] **DIN-CL-1** All sources listed with authority; conflicts asked
- [ ] **DIN-CL-2** Extraction complete (UNKNOWN where needed)
- [ ] **DIN-CL-3** Gap questions batched with defaults
- [ ] **DIN-CL-4** Brief sections 1-13 filled; open questions empty or accepted; APPROVED

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - DIN-T-brief Design Brief
- [references/examples.md](references/examples.md) - DIN-EX-landscape Worked example: landscape diagram -> draft brief inputs
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`design-requirements-analysis`, `design-hld-architecture`, `design-lld-authoring`, `design-mapping-spec`, `design-integration-patterns`, `design-decomposition`, `logicapps-workflow-new`, `quality-traceability-testing`, `governance-grounding`

## Next

`design-integration-patterns`, `design-decomposition`, `logicapps-workflow-new`

Machine-readable rules: `assets/rules.json`.

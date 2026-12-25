---
name: design-requirements-analysis
description: "Convert a business requirement document (BRD), user story, email thread or workshop notes into a numbered, testable requirements catalogue (functional REQ-ids, non-functional NFR-ids, acceptance criteria, scope, assumptions, risks) for an integration built on Azure Logic Apps Standard. Use at the start of any request that arrives as business language rather than a technical design."
metadata:
  title: "Requirements Analysis (BRD -> requirements catalogue)"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "requirements"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-requirements-analysis"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Requirements Analysis (BRD -> requirements catalogue)

Convert a BRD, user story, email thread or workshop notes into a numbered, testable requirements catalogue (REQ/NFR ids, acceptance criteria, scope, assumptions, risks). Do not design or build here.

## When to use

- A request arrives as business language rather than a technical design
- Phase 1 of orchestration-sdlc

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **RQA-01** `must` - One testable statement per ID using 'shall'; no 'etc.', 'fast', 'appropriate' - use numbers.
- **RQA-02** `must` - Every business rule becomes at least one acceptance criterion that can turn into a test scenario.
- **RQA-03** `must` - Every failure expectation becomes a REQ (drives the error matrix later).
- **RQA-04** `should` - Keep the user's terms here and add a glossary; translate to project vocabulary only in design.
- **RQA-05** `must` - Ask gaps in ONE batched message with a proposed default each (volumes, SLA, duplicates, ordering, retention, who is alerted).
- **RQA-06** `info` - Defaults when unanswered (ASSUMED-DEFAULT): at-least-once delivery with idempotency, Service Bus peek-lock, Try/Catch + Logger, non-recoverable -> complete + error log, recoverable -> dead-letter (Profile A). Profile B equivalents: HTTP/Recurrence trigger, Try/Catch with Response, status-code classification.

## Procedure

1. **Read everything, list sources**
   - BRD, stories, emails, sample files, interface specs, screenshots
   - note version/date/author
   - conflicting sources -> question, never silently choose
2. **Extract in business language**
   - Business goal & value (one sentence), owner/sponsor, consumers
   - Business events that start the integration
   - Actors / systems (producer, consumer, intermediaries, people alerted)
   - Data: entities, key ids, samples, formats (JSON/XML/EDI/flat file/IDoc), volumes (day/peak), size
   - Rules: validation, enrichment, routing, filtering, de-duplication, ordering, code translation
   - Timing: real-time vs batch, SLA/latency, cut-off times, time zones, calendars
   - Failure expectations: bad data vs system down (reject, retry, park, alert, manual fix, reprocess)
   - Compliance: PII, audit retention, SOX, GDPR, data residency
   - Environments/rollout: testers, UAT data, go-live, cut-over, parallel run
   - Out of scope (explicit)
3. **Write the catalogue (template RQA-T-catalogue)**
4. **Gate G1: show scope, REQ/NFR counts, assumptions, open questions; wait for confirmation (or the 'just build it' path)**

## Outputs

- `docs/requirements/<feature>.md` (Requirements catalogue) - 

## Checklist

- [ ] **RQA-CL-1** Every REQ testable, with source and acceptance criterion
- [ ] **RQA-CL-2** Failure expectations captured as REQs
- [ ] **RQA-CL-3** NFRs quantified (volumes, latency, retention)
- [ ] **RQA-CL-4** Open questions batched with defaults; G1 confirmation recorded

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - RQA-T-catalogue Requirements catalogue

## Related skills

`orchestration-sdlc`, `design-hld-architecture`, `design-migration`

## Next

`design-hld-architecture`

Machine-readable rules: `assets/rules.json`.

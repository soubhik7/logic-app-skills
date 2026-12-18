---
name: quality-performance-limits
description: "Capacity, throughput and platform-limit guidance for Logic Apps Standard - trigger and workflow concurrency (host.json), Foreach degree of parallelism, Service Bus prefetch/lock/delivery count, message and payload size limits, HTTP timeouts, run duration/retention, chunking, throttling and backoff, scale-out of the Standard plan, and cost drivers. Use when a requirement states volume/latency, a design handles large payloads or high throughput, or a flow is slow or throttled."
metadata:
  title: "Performance & Limits"
  status: "approved"
  since: "1.0.0"
  phase: "verify"
  source-phase: "review"
  profiles: "A,B"
  group: "quality"
  legacy-name: "logicapp-performance-limits"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Performance & Limits

Capacity, throughput and platform-limit guidance: trigger/workflow concurrency, Foreach parallelism, Service Bus lock/delivery, payload limits, HTTP timeouts, run duration, chunking, throttling and backoff, scale-out, cost drivers. Limits change - verify current numbers in Microsoft docs and record the source.

## When to use

- A requirement states volume/latency
- A design handles large payloads or high throughput
- A flow is slow or throttled

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **PERF-01** `must` - Verify current limits in 'Limits and configuration reference for Azure Logic Apps' before committing a design to one; cite the source and date in the ADR.
- **PERF-02** `must` - Raise concurrency only with evidence of downstream capacity.

## Checklist

- [ ] **PERF-CL-1** NFR volumes/latency mapped to concrete concurrency + lock settings
- [ ] **PERF-CL-2** Payload > broker limit handled by claim-check
- [ ] **PERF-CL-3** No unbounded loop/Until; no sequential Foreach over thousands of items with an HTTP call each without a plan
- [ ] **PERF-CL-4** Backoff + max retry bound so retries don't outlive the SB lock / sync timeout
- [ ] **PERF-CL-5** Load test scenario (volume ramp, large payload) with pass criteria
- [ ] **PERF-CL-6** Limits assumptions cited with documentation date

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - PERF-DT-figures Planning figures (verify); PERF-DT-knobs Throughput knobs
- [references/templates.md](references/templates.md) - PERF-T-sizing Sizing worksheet (Design Brief)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `setting.concurrency.trigger`, `setting.concurrency.foreach`, `setting.contentTransfer`, `setting.timeout`, `setting.retryPolicy`, `loop.limits`, `pattern.P8`, `pattern.P11`.

## Related skills

`logicapps-loops`, `logicapps-triggers`, `design-integration-patterns`, `design-decomposition`, `logicapps-catalog`

## Next

`quality-code-review`

Machine-readable rules: `assets/rules.json`.

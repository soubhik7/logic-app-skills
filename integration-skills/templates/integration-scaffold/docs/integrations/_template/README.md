# Integration folder template

Copy to `docs/integrations/<ID>-<name>/` (folders starting with `_` are ignored by hooks and reconciliation).

| File | Who writes it |
|---|---|
| `requirements.md`, `hld.md`, `mapping-spec.md` | analyst / architect (skills design-*) |
| `lld/lld.md`, `lld/original/` | **input**, immutable to the agent; `lld/lld.lock.json` holds its sha256 |
| `lld-redacted.md`, `pii-report.json` | PII gate (Invoke-LldPiiRedaction.ps1, LBO-12) - the PII-stripped LLD every later stage reads, and a value-free report |
| `pii-allow.json` (optional) | person - values to keep un-redacted, e.g. a functional mailbox the build needs: `{ "allow": ["..."] }` |
| `decisions.md` | agent appends `proposed`; a person approves |
| `reconciliation.md` | Invoke-DecisionReconciliation.ps1 only |
| `questions.md` / `questions.json` | readiness check + clarification loop |
| `build-plan.md`, `solution.json` | planner / orchestrator |
| `TRACEABILITY.md`, `BUILD-REPORT.md` | orchestrator at Gate B |
| `review.md`, `acceptance.md` | person (Gate B review, acceptance criteria) |
| `memory/` (`episodes.md`, `lld.md`, `workflows/wf-*.md`) | agent appends with Add-MemoryEntry.ps1 (episodes, lessons, known issues are active at once; facts are `proposed` until a person activates them) - see `memory/README.md` |

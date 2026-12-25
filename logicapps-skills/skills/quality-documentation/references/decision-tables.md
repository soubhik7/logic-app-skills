<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Documentation - decision tables

## DOC-DT-set - Document set

| doc | location | audience | sourceOfTruth |
|---|---|---|---|
| Requirements | docs/requirements/ | business, QA | BRD |
| HLD + ADRs | docs/architecture/ | architects | approved HLD |
| Design Brief / LLD / mapping | docs/design/ | developers, reviewers | approved design |
| Workflow README section | root README.md (Profile B: layer README.md) | devs, support | workflow.json |
| Runbook | docs/runbook/<wf>.md | support/on-call | platform-monitoring-operations |
| Release notes | PR / release | release manager | diff + manifest |
| Interface spec | docs/interfaces/<entity>.md | partner teams | mapping spec |

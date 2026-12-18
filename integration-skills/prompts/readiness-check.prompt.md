---
description: "Check an LLD for missing or ambiguous facts before building"
agent: "readiness-reviewer"
---

First strip PII from the LLD (`pwsh -NoProfile -File .github/skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Integration ${input:integration}`, LBO-12) and report the counts per category. Then run the readiness check on `docs/integrations/${input:integration}/lld-redacted.md` (skill `design-lld-readiness`). Report BLOCKER, MAJOR and MINOR questions with proposed defaults. Do not answer them yourself.

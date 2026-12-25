<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Design Intake (LLD / discussion / docs -> Design Brief) - notes

## Step 2 - Extract (fill all, write "UNKNOWN" instead of guessing)

11. Idempotency/duplicates: what happens if the same message arrives twice or a step reruns.

## Upstream / downstream

If the input is a BRD or HLD rather than an LLD, run `design-requirements-analysis`, `design-hld-architecture` and `design-lld-authoring` first; for field mappings use `design-mapping-spec`. Full sequence: `orchestration-sdlc`.

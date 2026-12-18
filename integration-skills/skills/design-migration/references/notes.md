<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Migration to Logic Apps Standard - notes

## Step 4 - Convert to requirements

Write `docs/requirements/<feature>.md` capturing *observed behaviour* (including quirks that consumers depend on). Mark each quirk KEEP / FIX / DROP with sign-off. Then HLD -> LLD -> mapping spec using the migrated maps as the baseline.

## Step 5 - Prove equivalence

- Run parallel (shadow) with output to a non-production sink or to production with consumer-side dedupe, until diffs are explained.

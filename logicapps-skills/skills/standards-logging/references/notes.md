<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logging (Common Azure Logger via APIM) - notes

## What varies per log point

For business errors (no receiver) use fixed `error.message`, `error.kind: "400"` and a descriptive `error.stack` JSON.

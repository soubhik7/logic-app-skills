<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Expressions - decision tables

## EXP-DT-syntax - Syntax forms

| form | meaning | use |
|---|---|---|
| "@expr" | evaluates; keeps its type (object/array/number/bool) | whole value is one expression |
| "text @{expr} text" | interpolation; always a string | embedding in text, object leaves (Profile A envelope) |
| "@@" | literal @ | ParseJson schema keys such as @@odata.nextLink |
| 'it''s' | single quote escape | always double the quote |

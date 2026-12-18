<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Transforms (decision hub) - notes

## JSON -> XML via XSLT (project standard)

Map file: `src/LogicApp/Artifacts/Maps/<Source>-<Target>-<Entity>.xslt` (e.g. `S4-Zoocent-BillingDocument.xslt`).

1. Wrap the JSON in a single named root (`{"BillingDocument": ...}`) before `xml(json(...))`; `xml()` needs exactly one root. The XSLT matches on that root.

6. Arrays of one element: `xml(json())` turns single-item arrays into a single element - XSLT must handle 1..n (use `for-each` on the element name, not position).

7. JSON keys must be valid XML names (no spaces, no leading digits, no `@`); sanitise upstream or in a `Select` first.

8. Empty/null nodes become empty elements; use `xsl:if test="normalize-space(.)"` for optional output.

## XSLT authoring conventions

and in XSLT `<xsl:param name="CorrelationId"/>`.

- Date/number formatting in XSLT (`format-number`, `substring`) rather than in Logic App when it's purely mapping.

## Generated file naming

(The README still says `<workflowRunId>`; the workflow uses `correlationId` - keep README in sync when changing.)

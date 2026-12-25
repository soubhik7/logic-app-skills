---
name: logicapps-transform-xslt
description: "Advanced XSLT recipes for Logic Apps Standard Xslt action - XML to XML, XML to JSON and JSON to JSON with XSLT 3.0 (xml-to-json, json-to-xml, maps/arrays), namespaces, grouping (xsl:for-each-group), lookups with inline key tables, parameters, conditional output, date/number formatting, CSV via tokenize, debugging and local testing. Use when a mapping is more than a flat rename or the target is XML."
metadata:
  title: "XSLT Recipes"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transform-xslt"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# XSLT Recipes

Advanced XSLT recipes for the Xslt action: XML->XML with namespaces, XML->JSON and JSON->JSON with XSLT 3.0, grouping, lookups, parameters, conditional output, dates/numbers, CSV via tokenize, testing and failure behaviour.

## When to use

- A mapping is more than a flat rename
- The target is XML

## Load first

Read these skills before this one: `standards-project`, `logicapps-transforms`, `design-mapping-spec`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **XSL-01** `must` - Maps live in Artifacts/Maps/<Source>-<Target>-<Entity>.xslt; content must be well-formed XML (JSON input wrapped and xml(json(...)) first); output body() is a string.
- **XSL-02** `must` - Declare version 3.0 only for 3.0 features (xml-to-json, json-to-xml, maps, xsl:iterate); else 1.0 for portability; verify on a deployed run - local processors differ.
- **XSL-03** `must` - Match on the real namespace URI (wrong namespace = empty output, no error); local-name() only as last resort.
- **XSL-04** `mustNot` - Use document() for external files; embed small lookup tables (key()), pass them as parameters, or pre-join; large/changing tables -> SQL lookup before the transform.
- **XSL-05** `must` - Optional output with xsl:if normalize-space; defaults (Qty[normalize-space()], '0')[1] (2.0+); keep time-zone conversion out of XSLT unless the spec requires it.
- **XSL-06** `info` - Output control: xsl:output method xml|text|json; xsl:strip-space elements='*'.
- **XSL-07** `must` - Parameters: declare xsl:param and pass via inputs.parameters; values are strings - cast with xs:integer() etc.
- **XSL-08** `must` - Test locally (Saxon-HE CLI, VS Code XSLT extension, dotnet XslCompiledTransform for 1.0) and diff to the expected file; state if not run.
- **XSL-09** `must` - Bad/missing input fails the action: name it with Transform (non-recoverable); xsl:message terminate='yes' for mandatory-field violations.
- **XSL-10** `info` - Pitfalls: single-element arrays from xml(json()); invalid XML names in JSON keys; BOM; non-UTF-8; very large inputs; XSLT 1.0 for-each order is document order - add xsl:sort.

## Contract (capability routing)

- Provides: `artifact:xslt-map`, `transform:xslt`
- Modes: create
- Produces: `Artifacts/Maps/*.xslt`

## Checklist

- [ ] **XSL-CL-1** Version declared minimal; namespaces exact
- [ ] **XSL-CL-2** 1..n repeats handled; optional output guarded
- [ ] **XSL-CL-3** Local test against fixtures run (or stated)
- [ ] **XSL-CL-4** Action named Transform*; map exists

## References

Open only the file you need:

- [references/examples.md](references/examples.md) - XSL-EX-action Action shape; XSL-EX-ns XML -> XML with namespaces; XSL-EX-xml2json XML -> JSON (XSLT 3.0 maps/arrays); XSL-EX-json2json JSON -> JSON (XSLT 3.0); XSL-EX-group Grouping; XSL-EX-csv CSV text -> XML (2.0+)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.xslt`, `expr.pattern.xmlWrapRoot`, `standard.naming.maps`.

## Related skills

`logicapps-transform-liquid`, `logicapps-transform-csv-flatfile`, `logicapps-catalog`

## Next

`logicapps-validate`

Machine-readable rules: `assets/rules.json`.

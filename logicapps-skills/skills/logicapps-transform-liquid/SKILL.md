---
name: logicapps-transform-liquid
description: "Liquid template transformations in Logic Apps Standard - the Liquid action kinds (JsonToJson, JsonToText, XmlToJson, XmlToText), map files in Artifacts/Maps, DotLiquid syntax and C#-style naming gotchas, loops/conditionals/filters, building JSON or XML/text output, arrays and null handling, calling from workflow.json, testing and limits. Use when a JSON->JSON, JSON->text or XML->JSON/text mapping should be template-driven and readable. Covers whitespace control ({%- -%}), comma handling in loops and numeric defaults (Default filter) so the output stays valid JSON."
metadata:
  title: "Liquid Transforms"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transform-liquid"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Liquid Transforms

Liquid action kinds (JsonToJson, JsonToText, XmlToJson, XmlToText), map files, DotLiquid syntax and filter naming (C#-style names verified in the StarterKit map), loops/conditionals, JSON escaping, warnings accumulator, testing and limits.

## When to use

- A JSON->JSON, JSON->text or XML->JSON/text mapping should be template-driven and readable

## Not for

- XML with namespaces/grouping/sorting (XSLT)
- Simple rename/filter of an array (Select)
- Regex, crypto, date-zone math, lookups (custom code)

## Load first

Read these skills before this one: `standards-project`, `logicapps-transforms`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **LIQ-01** `must` - kind JsonToJson | JsonToText | XmlToJson | XmlToText; map in Artifacts/Maps (validator checks); output JSON object for ...ToJson, string for ...ToText; action name contains Transform.
- **LIQ-02** `info` - Verified: JsonToText (Mars map, lowercase | escape) and JsonToJson (StarterKit ado-status-spec.liquid, 302 lines). XmlToJson / XmlToText remain UNVERIFIED.
- **LIQ-03** `must` - Use the C#-style filter names seen in the working StarterKit map and the validated Magento outbound map (Append, Replace, StripNewlines, StripHtml, Strip, Default, Downcase, Split, First, Last, Truncate, Plus, Date, DividedBy, Times, Remove, Slice); test any other filter in a run first. There is no `Divide` filter in DotLiquid - use `DividedBy` for unit conversion (B-414).
- **LIQ-04** `must` - Whitespace control with {%- -%}; emit commas yourself (unless forloop.last / forloop.last == false); result must parse as JSON for ...ToJson.
- **LIQ-05** `must` - Strings are NOT auto-escaped for JSON: escape quotes, backslashes and newlines (or sanitise upstream).
- **LIQ-06** `must` - Unquoted numbers must be numeric/non-empty: {{ x | Default: 0 }}; missing properties print empty; compare against nil and ''.
- **LIQ-07** `info` - Property names in content.x.y are case-sensitive; dates via Date: .NET format strings ('now' | Date: works).
- **LIQ-08** `must` - No access to workflow variables/expressions inside the template: pass everything in content (StarterKit: {request, bundle}).
- **LIQ-09** `info` - No includes/lookups; embed small tables with case or pre-resolve.
- **LIQ-10** `should` - Keep large maps commented ({% comment %} header: inputs, outputs, precedence, field-name style); split before ~300 lines; precedence request override -> source data -> stated default, every guess listed in warnings.
- **LIQ-11** `must` - Test with a DotLiquid-compatible runner or a designer run against fixtures; at minimum validate that the output parses; state if not run.
- **LIQ-12** `info` - Limits: about 1 MB map file, payload tens of MB (verify); large arrays are slow - batch or use XSLT/Function.
- **LIQ-13** `must` - DotLiquid Replace treats its first argument as a REGULAR EXPRESSION, not a literal: escape metacharacters (. * + ? ( ) [ ] { } | ^ $ and the backslash) or the replacement silently matches the wrong text. Example: to replace a literal dot use Replace: '\.', '_'; Replace: '.', '_' replaces every character. Test every Replace with a value that contains the special characters (B-413).
- **LIQ-14** `must` - When a validated map already exists for the same message type (or a materially similar pattern, e.g. promotional/virtual sales-line renumbering with running counters), implement its field-by-field logic in full. Do not replace an implemented business rule with a warnings[] stub / skipped category unless the source data genuinely cannot support it - state the gap in the mapping spec first (B-414).
- **LIQ-15** `must` - Normalise case (Downcase) before comparing enumerated business codes (e.g. weight UoM, error type, credit-management status) against literal values, unless the source system contract guarantees fixed casing; an exact-case compare that misses lowercase/mixed-case values is a silent correctness bug (B-414).

## Contract (capability routing)

- Provides: `artifact:liquid-map`, `transform:liquid`
- Modes: create
- Produces: `Artifacts/Maps/*.liquid`

## Checklist

- [ ] **LIQ-CL-1** Kind correct and verified (or reported UNVERIFIED)
- [ ] **LIQ-CL-2** Free text JSON-escaped (quotes, backslashes, newlines)
- [ ] **LIQ-CL-3** Null/absent/empty-array fixtures pass and output parses
- [ ] **LIQ-CL-4** Map commented; action named Transform*

## References

Open only the file you need:

- [references/examples.md](references/examples.md) - LIQ-EX-action Action (Profile B, verified); LIQ-EX-json JSON template basics; LIQ-EX-text Text output (JsonToText); LIQ-EX-escape JSON-escape free text (no JSON filter exists); LIQ-EX-warnings Warnings accumulator + set membership; LIQ-EX-filters2 Additional verified filters (validated Magento outbound map); LIQ-EX-renumber Running-counter position renumbering for promo/virtual line items
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.liquid`, `standard.naming.maps`, `finding.F-017`.

## Related skills

`logicapps-transform-xslt`, `logicapps-transform-custom-code`, `logicapps-ado-connector`, `logicapps-transform-csv-flatfile`, `logicapps-catalog`

## Next

`logicapps-validate`

Machine-readable rules: `assets/rules.json`.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Liquid Transforms - notes

## Action (workflow.json)

`kind`: `JsonToJson` | `JsonToText` | `XmlToJson` | `XmlToText`. File in `src/LogicApp/Artifacts/Maps/*.liquid` (checked by `logicapps-validate`). Output: `body('...')` (JSON object for ...ToJson, string for ...ToText). Keep "Transform" in the action name (non-recoverable classification).

## Template basics

- Output tags `{{ }}`; logic tags `{% %}`; `-` trims whitespace (`{%-`, `-%}`) - essential for clean JSON.

- Conditionals: `{% if x == 'A' %}...{% elsif %}...{% else %}...{% endif %}`, `{% unless %}`, `{% case x %}{% when 'A' %}`.

- Loops: `for`, `forloop.index`, `forloop.first/last`, `limit:`/`offset:`; `assign`, `capture`, `increment`.

## DotLiquid gotchas (Logic Apps)

- Strings are NOT auto-escaped for JSON: wrap with `| Escape` carefully (that is HTML escaping) or sanitise upstream; quotes/newlines in data corrupt JSON. For free text fields prefer a prior `replace`/Compose step or XSLT/JS.

- Dates: `{{ d | Date: "yyyy-MM-dd" }}` uses .NET format strings.

- XML input kinds (`XmlToJson`/`XmlToText`) expose the XML as converted JSON (attributes/text conventions per `json(xml())`) - inspect a real conversion first.

## Verified in this repo

- Mars: `Transform_JSON_To_XML_Using_Liquid` (`kind: JsonToText`, `content` from `triggerBody()?['contentData']`) generating XML with `{{ content.field | escape }}` on every value (`sandbox/LimsSys/.../S4-LIMS-InspectionLotReq.liquid`).

- StarterKit: `Transform_to_status_spec` (`kind: JsonToJson`, `content: @triggerBody()`, `map: { source: "LogicApp", name: "ado-status-spec.liquid" }`) in `wf-ado-spec-transform`, which just wraps the action in Try/Catch and returns `@body('Transform_to_status_spec')`. Input `{ request, bundle }`, output `{ spec, warnings, assets }`.

- Magento: `src/Magento/EOSMagento-S4-Recalculation-OutboundMapping.liquid` (validated JsonToJson sales-order outbound map). Build the JSON inline with `{% if x == '' or x == nil %}null{% else %}"{{ x }}"{% endif %}` blocks directly where each field is emitted (not only pre-computed into variables first); use `Slice`/`Date` for date truncation+formatting, `DividedBy`/`Times` for unit conversion and position math, `Remove` for prefix stripping, and the running-counter pattern (`counterVirtual`, `counterPromo`) for promo/virtual sales-line renumbering across every affected item category - see LIQ-EX-filters2 / LIQ-EX-renumber / rules LIQ-14/LIQ-15.

## Patterns from the StarterKit map (reuse, then unit-test)

- No JSON-escape filter. Every free-text value is escaped with `| Replace: '"', '\"' | StripNewlines` (and `StripHtml` + HTML entity `Replace`s for ADO HTML). Review the backslash step: the map's `Replace: '\\', '\\'` replaces a backslash pair with itself, so a backslash in ADO text can still break the JSON - add a fixture with `\\` and quotes.

- Warnings accumulator: `{% assign warns = warns | Append: 'text|~|' %}` then `{% assign list = warns | Split: '|~|' %}` and print with `forloop.last == false` commas.

- Compare against `nil` and `''` (`x != nil and x != ''`); dates via `Date: 'yyyy-MM-dd'` / `'now' | Date:`.

## Text output (JsonToText)

Use for emails, flat/EDI-like text, simple XML snippets, CSV lines:

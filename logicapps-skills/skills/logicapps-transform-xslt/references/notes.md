<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# XSLT Recipes - notes

## XSLT Recipes

Load `standards-project`, `logicapps-transforms` (decision + the JSON->XML wrapper rule) and `design-mapping-spec`. Maps live in `src/LogicApp/Artifacts/Maps/<Source>-<Target>-<Entity>.xslt`.

## Action shape

Output: `body('Transform_XML_To_XML')` (string). Content must be well-formed XML; for JSON input wrap and `xml(json(...))` first.

## XML -> JSON (XSLT 3.0)

Output is a JSON string -> `json(body('Transform_...'))` for later use. The `array{ for ... }` construct guarantees an array even for 1 item (solves the 1-vs-many problem of `json(xml())`). If `method="json"` is not honoured by the runtime, emit with `xml-to-json()` over `<array xmlns="http://www.w3.org/2005/xpath-functions">` markup (`xsl:output method="text"`). Test on a deployed run.

## JSON -> JSON (XSLT 3.0, for heavy restructuring)

Input is JSON text: wrap as a string element, then `<xsl:value-of select="json-to-xml(.)"/>` / `parse-json()`:

## Lookup / code translation

Avoid `document()` for external files (not available). Embed a small table in the stylesheet (`<my:uom><item k="PCE" v="EA"/></my:uom>` and use `key()`), or pass the table as an Xslt `parameter` / pre-join in the input. Large or frequently changing tables -> SQL lookup before the transform (`src/AzureSQL/Lookup`).

## Conditional / optional output

`<xsl:if test="normalize-space(Note)"><Note>...</Note></xsl:if>`; defaults `<xsl:value-of select="(Qty[normalize-space()], '0')[1]"/>` (2.0+).

## Dates & numbers

`format-number(Amount, '#0.00')`, `substring(Date,1,4)`; 2.0+: `format-date(xs:date(Date), '[Y0001]-[M01]-[D01]')`, `xs:dateTime` arithmetic. Keep time-zone conversion out of XSLT unless the mapping spec requires it.

## Output control

`<xsl:output method="xml|text|json" omit-xml-declaration="no"/>`; `method="text"` to emit flat/EDI-like text. Strip whitespace: `<xsl:strip-space elements="*"/>`.

## Parameters from the workflow

Declare `<xsl:param name="CorrelationId"/>` and pass via `inputs.parameters`. Parameters are strings; cast with `xs:integer()` etc.

## Failure behaviour

Bad/missing input -> action fails; name the action with `Transform` so the Catch classifies it non-recoverable. Add `xsl:message terminate="yes"` for mandatory-field violations you want surfaced explicitly.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Transforms (decision hub) - decision tables

## TRF-DT-matrix - Pick the technique

| from | to | first | alternatives | skill |
|---|---|---|---|---|
| JSON | XML (structured, repeats, namespaces) | XSLT via Xslt on xml(json(...)) | Liquid JsonToText for simple templated XML; C# for exotic logic | logicapps-transform-xslt |
| XML | XML | XSLT | Liquid XmlToText (simple); Parse XML with schema + Compose | logicapps-transform-xslt |
| XML | JSON | json(xml) + Select flatten | XSLT 3.0 xml-to-json; Liquid XmlToJson | logicapps-transform-xslt, logicapps-transform-liquid |
| JSON | JSON (rename/reshape/filter) | Select / Compose / Query | Liquid JsonToJson (reviewable template - used by wf-ado-spec-transform); XSLT 3.0; JS for heavy logic | logicapps-loops, logicapps-transform-liquid |
| JSON | text (email, report, custom format) | Liquid JsonToText | concat/join/formatDateTime; Compose | logicapps-transform-liquid |
| CSV | JSON/XML | split/Select, or inline JS/C# parser | XSLT 3.0 unparsed-text + tokenize; flat-file decode for fixed layouts | logicapps-transform-csv-flatfile |
| JSON | CSV | Create CSV table (Table) | Select + join for custom delimiters/quoting | logicapps-transform-csv-flatfile |
| fixed-width / delimited flat file | XML (and back) | Flat File Decoding / Encoding with XSD | custom code for irregular layouts | logicapps-transform-csv-flatfile |
| SAP IDoc (XML) | JSON / target XML | SAP built-in connector + XSLT | Parse XML with schema | logicapps-transform-edi-idoc |
| EDI X12 / EDIFACT | XML/JSON | Integration Account/B2B decode/encode, then XSLT | custom parser only if unsupported | logicapps-transform-edi-idoc |
| HL7 / FHIR | XML/JSON | HL7 connector or custom code, then XSLT/JSON | - | logicapps-transform-edi-idoc |
| Excel / PDF / binary / zip | any | Function or custom code; base64 helpers | - | logicapps-transform-custom-code |
| complex logic, lookups, crypto, regex-heavy, big loops | any | local .NET function or Azure Function | inline JS for small snippets | logicapps-transform-custom-code |
| validation only | - | Parse JSON (schema), XML Validation (XSD) | - | this skill |

## TRF-DT-artifacts - Where artifacts live (Standard)

| path | purpose |
|---|---|
| <app>/Artifacts/Maps/*.xslt\|*.liquid | Xslt and Liquid maps (map.source = LogicApp) |
| <app>/Artifacts/Schemas/*.xsd | XML validation / flat-file / parse-XML schemas |
| <app>/<workflow>/<Action>.js\|.csx | inline code files |
| functions/ (StarterKit) or src/Functions/ | local .NET custom code project (ADR required) |

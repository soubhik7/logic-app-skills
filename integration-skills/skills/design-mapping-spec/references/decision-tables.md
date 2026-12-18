<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Mapping Specification - decision tables

## MAP-DT-impl - Choose implementation

| situation | use | skill |
|---|---|---|
| JSON -> XML / XML -> XML / complex repeat or grouping | XSLT map (Artifacts/Maps/*.xslt) via Xslt | logicapps-transforms |
| Flat JSON reshaping, rename, filter | Select / Query / Compose | logicapps-loops, logicapps-actions-builtin |
| Validate input shape | ParseJson with schema (mark required fields) | logicapps-actions-builtin |
| Code lookups | app setting JSON, SQL lookup table (src/AzureSQL/Lookup) or a table embedded in the XSLT - state which | logicapps-transform-xslt |
| JSON->JSON / JSON->text templates | Liquid | logicapps-transform-liquid |
| XML->XML, XML->JSON, grouping | XSLT recipes | logicapps-transform-xslt |
| CSV / fixed-width / flat file | csv/flat-file techniques | logicapps-transform-csv-flatfile |
| IDoc / EDI / HL7 | industry-format techniques | logicapps-transform-edi-idoc |
| Heavy logic, binary, regex, crypto | inline code / local function / Azure Function (ADR required) | logicapps-transform-custom-code |

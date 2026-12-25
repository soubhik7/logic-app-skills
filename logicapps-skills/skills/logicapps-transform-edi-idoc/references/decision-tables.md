<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# IDoc, EDI & Industry Formats - decision tables

## EDI-DT-formats - Format handling

| format | transport | mapping |
|---|---|---|
| SAP IDoc | SAP built-in (ServiceProvider) connector: send/receive IDoc, RFC/BAPI; NCo libraries deployed with the Logic App; network path to SAP | Xslt over the IDoc XML (segments repeat, positional names, empty tags, string dates/numbers); EDI_DC40 carries DOCNUM, MESTYP, IDOCTYP, SNDPRN |
| EDI X12 / EDIFACT | B2B decode/encode + AS2 with an Integration Account-style store (partners, agreements, schemas, maps) | decode -> goodMessages/badMessages -> XSLT -> deliver; encode with envelope from the agreement |
| HL7 v2 / FHIR | HL7 connector/schema or custom code | XSLT / ParseJson + Liquid/Select; profile validation in a Function if required |
| cXML, UBL, PEPPOL, ISO 20022 | per partner | official XSD in Artifacts/Schemas; XmlValidation in and out; namespace-exact XSLT; one map per version chosen by Switch |
| PDF/Excel/zip/image | - | base64, process in a Function, store in Blob, pass references not bytes |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# IDoc, EDI & Industry Formats - notes

## SAP IDoc

- Format: IDoc arrives as XML (`<ORDERS05><IDOC BEGIN="1"><EDI_DC40 SEGMENT="1">...<E1EDK01 SEGMENT="1">`). Keep the original XML as the audit payload (claim-check large ones).

- IDoc -> JSON/other XML: `Xslt` over the IDoc XML. Notes: segments repeat (handle 1..n), fields are positional names (`E1EDP01/MENGE`), empty tags are common (`normalize-space`), numbers/dates are strings (`YYYYMMDD`, leading zeros), `EDI_DC40` control record carries `DOCNUM`, `MESTYP`, `IDOCTYP`, `SNDPRN` - use `DOCNUM` as the business key for logging/idempotency.

## EDI X12 / EDIFACT

- Inbound flow: AS2/SFTP receive -> `Decode X12/EDIFACT` -> output has `goodMessages`, `badMessages`, ack -> Foreach good message -> XSLT to canonical/target -> deliver; return 997/CONTRL/999 ack via encode + AS2/SFTP send; route bad messages to error handling with ack rejecting them.

## Binary / documents

PDF/Excel/zip/image: carry as base64 (`base64(...)`, `base64ToBinary`), process in a Function, store in Blob, pass references not bytes (`logicapps-transform-custom-code`, claim-check).

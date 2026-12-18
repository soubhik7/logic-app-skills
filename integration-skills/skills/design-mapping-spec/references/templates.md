<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Mapping Specification - templates

## MAP-T-table - Mapping table

Target path: `docs/design/<wf>-mapping.md`

```markdown
| # | Target path | Type/len/format | Mandatory | Source path | Rule (direct / constant / lookup / concat / conditional / derive) | Default if missing | Validation / on error | REQ |
|---|---|---|---|---|---|---|---|---|
| 1 | Invoice/ID | string(35) | Y | $.header.invoiceNo | direct, trim | - | missing => non-recoverable 400 | REQ-004 |
| 2 | Invoice/Date | xs:date | Y | $.header.postingDate | ISO-8601 -> yyyy-MM-dd | - | invalid => non-recoverable | REQ-005 |
| 3 | Line/Qty | decimal(13,3) | Y | $.items[*].qty | decimal point '.', no thousands sep | 0 | negative => reject | REQ-007 |
```

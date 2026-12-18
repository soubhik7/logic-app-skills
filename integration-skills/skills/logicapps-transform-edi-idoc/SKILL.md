---
name: logicapps-transform-edi-idoc
description: "Industry-format transformations in Logic Apps Standard - SAP IDoc (XML) send/receive and mapping to/from JSON or partner XML, EDI X12 and EDIFACT decode/encode with Integration Account partners and agreements, AS2, HL7/FHIR, cXML/UBL/PEPPOL style XML, acknowledgements (997/CONTRL), envelope handling, validation against XSD and splitting interchanges. Use when the source or target is IDoc, EDI, HL7 or another B2B/industry standard."
metadata:
  title: "IDoc, EDI & Industry Formats"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transform-edi-idoc"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# IDoc, EDI & Industry Formats

SAP IDoc send/receive and mapping, EDI X12/EDIFACT decode/encode with Integration Account partners and agreements, AS2, HL7/FHIR, cXML/UBL/PEPPOL XML, acknowledgements, envelopes, validation and interchange splitting.

## When to use

- The source or target is IDoc, EDI, HL7 or another B2B/industry standard

## Load first

Read these skills before this one: `standards-project`, `logicapps-transforms`, `logicapps-transform-xslt`, `quality-security-review`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **EDI-01** `must` - Confirm connector/Integration Account availability in current docs and record an ADR; generate action JSON once from the designer and copy it.
- **EDI-02** `must` - SAP connection params (sap_<instance>_*) in connections.json as @appsetting(); secrets in Key Vault.
- **EDI-03** `must` - Keep the original IDoc XML as the audit payload (claim-check large ones); use DOCNUM as the business key for logging/idempotency; dedupe on IDoc number + message type.
- **EDI-04** `must` - JSON/XML -> IDoc: XSLT producing the exact IDOC type XML validated against the XSD exported from SAP (WE60); EDI_DC40 partner profile values (WE20) from settings/routing, never hard-coded.
- **EDI-05** `must` - Capture SAP's returned IDoc number/status; 51/56 statuses classified recoverable vs data error per the Design Brief; log both.
- **EDI-06** `must` - EDI inbound: decode -> Foreach good message -> XSLT -> deliver; return 997/CONTRL/999 via encode + send; bad messages to error handling with a rejecting ack.
- **EDI-07** `must` - EDI outbound: canonical -> XSLT to schema-valid X12/EDIFACT XML -> Encode (ISA/GS or UNB/UNH, agreement control numbers) -> send; alert when an expected ack is missing.
- **EDI-08** `mustNot` - Generate control numbers by hand; they come from the agreement and must be unique across instances.
- **EDI-09** `must` - Separate EDI validation (agreement) from business validation after decode; process each transaction set with its own correlation id; settle the source once all sets are handled; never assume * and ~ delimiters.
- **EDI-10** `must` - AS2 certificates/keys in Key Vault; MDN receipts logged; partner onboarding checklist (ids, certs, endpoints, T/P indicator); PHI with secureData and no payload logging.

## Contract (capability routing)

- Provides: `transform:edi-idoc`
- Modes: create

## Checklist

- [ ] **EDI-CL-1** ADR on connector/Integration Account availability
- [ ] **EDI-CL-2** Schemas from official sources; validation in and out
- [ ] **EDI-CL-3** Acks and control numbers owned by the agreement
- [ ] **EDI-CL-4** Test matrix EDI-T1 covered

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - EDI-DT-formats Format handling
- [references/templates.md](references/templates.md) - EDI-T-brief Design Brief additions
- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.xslt`, `action.xmlValidation`, `pattern.P4`.

## Related skills

`logicapps-transform-custom-code`, `design-integration-patterns`, `logicapps-conditions`, `logicapps-catalog`

## Next

`quality-security-review`

Machine-readable rules: `assets/rules.json`.

---
name: logicapps-transforms
description: "Decision hub for ALL data transformation in Logic Apps Standard - which technique (XSLT, Liquid, Select/Compose expressions, Parse JSON/XML, inline JavaScript, C# script, local .NET function, Azure Function, flat-file/CSV, EDI/IDoc) to use for every format pair (JSON<->XML, JSON->JSON, XML->XML, XML<->JSON, CSV<->JSON/XML, flat file, IDoc, EDI X12/EDIFACT, HL7, Excel, base64/binary), plus the project's XSLT JSON->XML standard, XML->JSON basics and generated-file naming. Use first for any conversion or mapping question, then load the technique skill it points to. Every transform gets sample in/out fixtures and a non-recoverable bad-data path; maps the business maintains live in Artifacts/Maps; the choice and reason are recorded in the Design Brief."
metadata:
  title: "Transforms (decision hub)"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transforms"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Transforms (decision hub)

Which transformation technique for every format pair (XSLT, Liquid, Select/Compose, Parse JSON/XML, inline code, local function, Azure Function, flat file/CSV, EDI/IDoc), the XSLT JSON->XML standard, XML->JSON basics, validation actions and generated-file naming.

## When to use

- Any conversion or mapping question - then load the technique skill it points to

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **TRF-01** `must` - Fewest moving parts wins: expression/Select < Liquid < XSLT < inline code < local function < external Function; escalate only when the lower option can't express the mapping or becomes unreadable.
- **TRF-02** `must` - XML output with namespaces, grouping or repeats -> XSLT, not string concatenation.
- **TRF-03** `must` - Anything the business must review/maintain as a map -> XSLT or Liquid file in Artifacts/Maps (versioned, validated, testable offline).
- **TRF-04** `must` - Record the choice and reason as an ADR line in the Design Brief.
- **TRF-05** `must` - Every transform gets sample in/out fixtures, a non-recoverable failure path (bad data -> Complete, not DLQ) and a README note.
- **TRF-06** `must` - Validate untrusted input before transforming (ParseJson schema with required/types/nullables; XmlValidation); name validation actions with Validate/Parse/Transform.
- **TRF-07** `must` - JSON->XML via XSLT: wrap in one named root before xml(json(...)); map.source 'LogicApp'; output body() is a string; action name contains Transform; handle 1..n repeats; keys must be valid XML names; optional output with xsl:if normalize-space.
- **TRF-08** `must` - XSLT conventions: declare the version you use (1.0 unless needed); no document()/network; dynamic values via input or Xslt parameters; date/number formatting in XSLT for pure mapping; map changes update README + samples.
- **TRF-09** `must` - Generated file name <DOCTYPE>_<yyyy.MM.dd>_<HH.mm.ss>_<UPPER(correlationId)>.xml in its own Set_GeneratedFileName action (README still says workflowRunId - keep in sync).
- **TRF-10** `info` - Limits & pitfalls: Xslt content ~50 MB stateful (practical lower); UTF-8 only; BOM can break partners; wrong/absent map name = runtime BadRequest.

## Checklist

- [ ] **TRF-CL-1** Technique chosen by the matrix and recorded as ADR
- [ ] **TRF-CL-2** Map file in Artifacts/Maps; validator finds it
- [ ] **TRF-CL-3** Fixtures normal/edge/invalid; non-recoverable path
- [ ] **TRF-CL-4** Action name contains Transform/Validate/Parse

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - TRF-DT-matrix Pick the technique; TRF-DT-artifacts Where artifacts live (Standard)
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.xslt`, `action.liquid`, `action.select`, `action.parseJson`, `action.table`, `action.flatFileDecoding`, `action.flatFileEncoding`, `action.xmlValidation`, `action.invokeFunction`, `expr.pattern.xmlWrapRoot`, `expr.pattern.fileNameStamp`, `standard.naming.maps`.

## Related skills

`design-mapping-spec`, `logicapps-transform-xslt`, `logicapps-transform-liquid`, `logicapps-transform-custom-code`, `logicapps-transform-csv-flatfile`, `logicapps-transform-edi-idoc`, `logicapps-loops`, `logicapps-catalog`

## Next

`the technique skill`

Machine-readable rules: `assets/rules.json`.

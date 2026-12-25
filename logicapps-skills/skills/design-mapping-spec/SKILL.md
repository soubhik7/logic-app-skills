---
name: design-mapping-spec
description: "Create a field-level data mapping specification (source path -> target path, rule, default, format, cardinality, code lists) from sample payloads, XSD/JSON schema or a mapping spreadsheet, then derive the implementation (XSLT, Select/Compose, Parse JSON schema) and test payloads. Use whenever a requirement involves transforming or enriching messages between formats or systems."
metadata:
  title: "Mapping Specification"
  status: "approved"
  since: "1.0.0"
  phase: "design"
  source-phase: "lld"
  profiles: "A,B"
  group: "design"
  legacy-name: "logicapp-mapping-spec"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# Mapping Specification

Field-level data mapping specification (source -> target, rule, default, format, cardinality, code lists) from samples, XSD/JSON schema or a spreadsheet, then derive the implementation and test payloads.

## When to use

- A requirement transforms or enriches messages between formats or systems

## Load first

Read these skills before this one: `standards-project`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **MAP-01** `must` - Every mandatory target field has a source or constant/default; every source field is mapped or marked 'ignored' with a reason.
- **MAP-02** `must` - Row count in the table == XSLT/Select outputs (spot-check by name).
- **MAP-03** `must` - Escape special characters (& < > in XML, quotes/backslashes in JSON); keep precision-sensitive numbers as string/decimal, not floating point.
- **MAP-04** `must` - State the file naming rule for generated documents (logicapps-transforms).
- **MAP-05** `mustNot` - Invent target fields.

## Procedure

1. **Collect schemas and samples**
   - source and target schema (XSD/JSON schema/IDoc/flat-file layout)
   - at least 3 real-shaped samples: typical, minimal (mandatory only), edge (nulls, repeating groups, long strings, special characters, multiple lines)
   - spreadsheet only -> convert to the table and confirm
   - never invent target fields
2. **Mapping table (template MAP-T-table) + repeating groups, lookups/code lists, derived values, ordering, namespaces/encoding, dates/time zones, decimal/locale, null vs empty vs absent**
3. **Choose implementation (MAP-DT-impl; full matrix in logicapps-transforms)**
4. **Derive tests: per row with a rule/validation one sample each for normal, boundary, missing, invalid; expected outputs next to inputs (<case>.in.json, <case>.out.xml); run maps locally and say if not run**

## Outputs

- `docs/design/<wf>-mapping.md` (Mapping spec) - 
- `src/Test/Integration/SpecFlowProject.Test/Features/Samples/<wf>/` (Sample payloads) - 

## Checklist

- [ ] **MAP-CL-1** 3+ samples (typical, minimal, edge) collected
- [ ] **MAP-CL-2** Mapping table complete incl. repeats, lookups, dates, decimals, null/empty/absent
- [ ] **MAP-CL-3** Implementation chosen and recorded
- [ ] **MAP-CL-4** Test fixtures per rule; local map test run or stated as not run

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - MAP-DT-impl Choose implementation
- [references/templates.md](references/templates.md) - MAP-T-table Mapping table
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`logicapps-transforms`, `logicapps-expressions`, `logicapps-transform-xslt`, `logicapps-transform-liquid`, `logicapps-transform-csv-flatfile`, `logicapps-transform-edi-idoc`, `logicapps-transform-custom-code`

## Next

`Design Brief section 6 references the mapping doc`, `build per logicapps-transforms`

Machine-readable rules: `assets/rules.json`.

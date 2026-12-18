---
name: logicapps-transform-csv-flatfile
description: "CSV, delimited and fixed-width flat-file handling in Logic Apps Standard - CSV to JSON (header mapping, quoted fields, delimiters, large files), JSON to CSV with the Create CSV table action, Flat File Decoding/Encoding with XSD schemas, fixed-width and positional files, encoding/BOM/line endings, headers/footers/trailers, batching big files and per-row error handling. Use for any file-based tabular or positional format conversion. Includes typed, null-safe column conversion and when quoted fields need a code parser instead of split()."
metadata:
  title: "CSV & Flat Files"
  status: "approved"
  since: "1.0.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "logicapps-transforms"
  legacy-name: "logicapp-transform-csv-flatfile"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# CSV & Flat Files

CSV to JSON, JSON to CSV (Create CSV table), Flat File Decoding/Encoding with XSD schemas, fixed-width/positional files, encoding/BOM/line endings, headers/trailers, large files and per-row error handling.

## When to use

- Any file-based tabular or positional format conversion

## Load first

Read these skills before this one: `standards-project`, `logicapps-transforms`, `design-mapping-spec`.

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **CSV-01** `must` - Strip BOM and \r first; skip a blank trailing line (Query with not(empty(trim(item())))).
- **CSV-02** `must` - Header-driven mapping: read the header row once, validate column order/names (different = non-recoverable), then index by position.
- **CSV-03** `must` - Typed conversion with null-safety: if(empty(x), null, int(x)); ?[...] / coalesce.
- **CSV-04** `mustNot` - Use split for quoted fields - switch to a code parser.
- **CSV-05** `info` - Create CSV table output: header row, comma delimiter, CRLF; values with commas/quotes/newlines quoted by the action (verify with fixtures); other delimiters/quote rules via Select + join or replace.
- **CSV-06** `must` - Flat-file schemas in Artifacts/Schemas/<Layout>.xsd with b: annotations (record_delimiter, field_delimiter, pos_length, child_order, tag_name, justification, pad_char); generate the exact action JSON from the designer once (property names are version-specific).
- **CSV-07** `must` - Multi-record files: header/detail/trailer records with tag_identifier/tag_name; validate trailer counts/control totals; mismatch = non-recoverable.
- **CSV-08** `must` - Encoding per the mapping spec (UTF-8, windows-1252, UTF-16): non-UTF-8 content via base64 + code decode; line endings, decimal separator, date format, trailing delimiters, padding as the partner requires.
- **CSV-09** `must` - Row-level errors per Design Brief policy: reject whole file (default: complete, error log, move file to error/) vs skip-and-report (reject file, counts); never silently drop rows; always log read/accepted/rejected counts.
- **CSV-10** `must` - Large files: split with a Function or page-wise; bounded concurrency; claim-check big files in Blob.

## Contract (capability routing)

- Provides: `transform:csv-flatfile`
- Modes: create

## Checklist

- [ ] **CSV-CL-1** Approach chosen per the decision table
- [ ] **CSV-CL-2** Encoding/BOM/line endings handled
- [ ] **CSV-CL-3** Row-level error policy implemented with counts
- [ ] **CSV-CL-4** Fixtures CSV-T1 covered

## References

Open only the file you need:

- [references/decision-tables.md](references/decision-tables.md) - CSV-DT-decide Decide
- [references/examples.md](references/examples.md) - CSV-EX-split CSV -> JSON (simple); CSV-EX-table JSON -> CSV; CSV-EX-decode Flat File Decoding (UNVERIFIED shape)
- [references/notes.md](references/notes.md) - background and verified shapes by topic
- [references/tests.md](references/tests.md) - test scenarios and anti-patterns

## Catalogue entries

Exact shapes live in skill `logicapps-catalog` (assets/catalog/*.json): `action.table`, `action.flatFileDecoding`, `action.flatFileEncoding`, `expr.pattern.csvSplit`, `action.select`.

## Related skills

`logicapps-loops`, `logicapps-actions-connector`, `logicapps-transform-custom-code`, `quality-performance-limits`, `logicapps-catalog`

## Next

`logicapps-validate`

Machine-readable rules: `assets/rules.json`.

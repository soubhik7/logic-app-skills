<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# CSV & Flat Files - notes

## CSV -> JSON (simple, expression-based)

- Strip BOM and `\r` first; skip blank trailing line (`@filter` via `Query` with `@not(empty(trim(item())))`).

- Typed conversion with null-safe: `@if(empty(x), null, int(x))`; use `?[...]`/`coalesce` (`logicapps-expressions`).

## JSON -> CSV

Output `body('Create_CSV_table')` (string with header row, comma delimiter, `\r\n`). Other delimiters/quote rules (semicolon, tab, always-quote): build with `Select` + `join(...)`, or post-process with `replace`. Values containing commas/quotes/newlines are quoted by the action; verify with fixtures.

## Flat File Decoding / Encoding (schema-driven)

Schema files: `src/LogicApp/Artifacts/Schemas/<Layout>.xsd` using flat-file annotations (`b:` namespace `http://schemas.microsoft.com/BizTalk/2003`: `record_delimiter`, `field_delimiter`, `pos_length`, `child_order`, `tag_name`, `justification`, `pad_char`). Author/validate it in the BizTalk-style flat file schema wizard or VS Code, store in repo.

Output = XML -> `json(xml(...))`/XSLT onward. Encoding is the reverse (`FlatFileEncoding`, XML in -> text out). Generate the exact action JSON from the designer once and copy it, as property names (schema reference, options) are version-specific; verify in the portal.

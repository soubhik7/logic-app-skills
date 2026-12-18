<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# CSV & Flat Files - decision tables

## CSV-DT-decide - Decide

| case | approach |
|---|---|
| Small CSV (< few thousand rows), no quotes/embedded delimiters | expression split + Select |
| CSV with quotes, embedded commas/newlines, varied delimiters | inline JS / C# / local function parser - never hand-roll with split |
| Fixed-width / positional / multi-record (header/detail/trailer) | Flat File Decoding with annotated XSD, or custom code if irregular |
| JSON array -> CSV | Create CSV table (Table, format CSV) |
| JSON/XML -> flat file | Flat File Encoding with schema, or Select + join for simple delimited |
| Very large files (> ~50 MB / > 100k rows) | stream/split via Function or Data Factory; never load the whole file into a variable |

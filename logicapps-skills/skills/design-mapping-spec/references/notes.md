<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Mapping Specification - notes

## Step 4 - Derive tests from the table

For each row with a Rule or Validation produce at least one sample: normal, boundary, missing, invalid. Record expected output files next to inputs (`<case>.in.json`, `<case>.out.xml`). Where XSLT is used, verify locally (e.g. `dotnet`/`xsltproc`/VS Code XSLT tooling) and say if not run.

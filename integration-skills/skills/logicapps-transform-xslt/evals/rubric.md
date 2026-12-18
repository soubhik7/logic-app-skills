# Judge rubric - logicapps-transform-xslt

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| XSL-01 | must | Maps live in Artifacts/Maps/<Source>-<Target>-<Entity>.xslt; content must be well-formed XML (JSON input wrapped and xml(json(...)) first); output body() is a string. |
| XSL-02 | must | Declare version 3.0 only for 3.0 features (xml-to-json, json-to-xml, maps, xsl:iterate); else 1.0 for portability; verify on a deployed run - local processors differ. |
| XSL-03 | must | Match on the real namespace URI (wrong namespace = empty output, no error); local-name() only as last resort. |
| XSL-04 | mustNot | Use document() for external files; embed small lookup tables (key()), pass them as parameters, or pre-join; large/changing tables -> SQL lookup before the transform. |
| XSL-05 | must | Optional output with xsl:if normalize-space; defaults (Qty[normalize-space()], '0')[1] (2.0+); keep time-zone conversion out of XSLT unless the spec requires it. |
| XSL-07 | must | Parameters: declare xsl:param and pass via inputs.parameters; values are strings - cast with xs:integer() etc. |
| XSL-08 | must | Test locally (Saxon-HE CLI, VS Code XSLT extension, dotnet XslCompiledTransform for 1.0) and diff to the expected file; state if not run. |
| XSL-09 | must | Bad/missing input fails the action: name it with Transform (non-recoverable); xsl:message terminate='yes' for mandatory-field violations. |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |

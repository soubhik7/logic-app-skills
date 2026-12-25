# Judge rubric - logicapps-transform-liquid

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| LIQ-01 | must | kind JsonToJson / JsonToText / XmlToJson / XmlToText; map in Artifacts/Maps (validator checks); output JSON object for ...ToJson, string for ...ToText; action name contains Transform. |
| LIQ-03 | must | Use the C#-style filter names seen in the working StarterKit map and the validated Magento outbound map (Append, Replace, StripNewlines, StripHtml, Strip, Default, Downcase, Split, First, Last, Truncate, Plus, Date, Divi |
| LIQ-04 | must | Whitespace control with {%- -%}; emit commas yourself (unless forloop.last / forloop.last == false); result must parse as JSON for ...ToJson. |
| LIQ-05 | must | Strings are NOT auto-escaped for JSON: escape quotes, backslashes and newlines (or sanitise upstream). |
| LIQ-06 | must | Unquoted numbers must be numeric/non-empty: {{ x / Default: 0 }}; missing properties print empty; compare against nil and ''. |
| LIQ-08 | must | No access to workflow variables/expressions inside the template: pass everything in content (StarterKit: {request, bundle}). |
| LIQ-11 | must | Test with a DotLiquid-compatible runner or a designer run against fixtures; at minimum validate that the output parses; state if not run. |
| LIQ-13 | must | DotLiquid Replace treats its first argument as a REGULAR EXPRESSION, not a literal: escape metacharacters (. * + ? ( ) [ ] { } / ^ $ and the backslash) or the replacement silently matches the wrong text. Example: to repl |
| LIQ-14 | must | When a validated map already exists for the same message type (or a materially similar pattern, e.g. promotional/virtual sales-line renumbering with running counters), implement its field-by-field logic in full. Do not r |
| LIQ-15 | must | Normalise case (Downcase) before comparing enumerated business codes (e.g. weight UoM, error type, credit-management status) against literal values, unless the source system contract guarantees fixed casing; an exact-cas |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |

# Judge rubric - logicapps-validate

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| VAL-01 | mustNot | Silence the linter by deleting checks, editing the registry, or adding a registry entry without evidence (raise a proposal instead). |
| VAL-02 | must | Report each error with file, action name and the corrected snippet; rerun until clean. |
| VAL-03 | must | If a rule is wrong for a legitimate case, say so to the user and explain. |

## NFR criteria

| NFR | Check |
|---|---|
| REL-01 | see skill quality-judging NFR catalogue |

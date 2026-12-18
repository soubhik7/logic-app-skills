# Judge rubric - functions-app

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| FA-01 | mustNot | Overwrite or modify an existing Function App folder; report EXISTS and stop (create mode only). |
| FA-02 | mustNot | Write secret values, keys, connection strings or function keys into code, settings examples or workflow specs; names and Key Vault references only. |
| FA-03 | must | Authenticate Logic App to Function App with managed identity (Entra token); the audience comes from an app setting. Function keys are not used. |
| FA-04 | must | Define request and response contracts as typed records from the LLD fields; reject invalid input with 400 and a problem body; never echo internal exception text. |
| FA-05 | must | Every setting the code reads is listed by name in the settings output and in the provisioning list; no setting is read that the report does not list. |
| FA-07 | must | Package versions, runtime version and the exact hosting configuration are not in this repo as verified shapes: take them from the gap intake or a project sample and mark the rest UNVERIFIED (governance-grounding). |
| FA-08 | must | Add a unit-test scaffold for every operation and run it when a build environment exists; otherwise say it was not run. |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |

# Judge rubric - apim-policies

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| APIMP-01 | mustNot | Put a literal tenant id, audience, issuer, scope, backend URL, trigger sig, subscription key or password in a policy file. Everything environment specific is a {{named value}}; the sig and any secret named value is backe |
| APIMP-02 | must | Delete the inbound Authorization header (APIM-T-rewrite) before the request reaches the Logic App. |
| APIMP-03 | must | Order the inbound section as in APIM-DT-order: base, request guard, validate-jwt, scope check, backend, rewrite, delete Authorization. |
| APIMP-04 | must | The <TriggerName> in rewrite-uri equals the trigger name in the workflow.json the API calls (case sensitive); one operation maps to one workflow. |
| APIMP-05 | must | Guards and failures return JSON with a status code from the LLD error matrix (400, 401, 413, 415, 429, 502). Never echo the backend body, the token, the sig or a stack trace. |
| APIMP-06 | must | Every {{name}} used in a policy exists in the APIM_Operations.json NamedValues list of every environment (checked by apim-api-design step 6). |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |
| SEC-02 | see skill quality-judging NFR catalogue |

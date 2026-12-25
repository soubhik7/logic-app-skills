# Judge rubric - platform-infra-bicep

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| IB-01 | mustNot | Overwrite existing infrastructure code or resources; report EXISTS and stop (create mode only). |
| IB-02 | mustNot | Put secret values, keys, connection strings, SAS tokens or passwords in Bicep, parameter files or reports. Secret NAMES only; values are set out of band. |
| IB-03 | mustNot | Run a deployment or what-if against a real subscription from this skill; produce the commands for the user. |
| IB-04 | must | Least privilege: role assignments scoped to the narrowest resource that works (entity before namespace, secret-read before vault admin); each assignment states the workflow action that needs it. |
| IB-05 | must | Resource API versions and built-in role-definition ids are not verified in this repo: take them from current Microsoft documentation, cite the page and date in the file header, and list them under UNVERIFIED until a revi |
| IB-06 | must | Entity names, counts and limits come from the LLD or a question id; unstated Service Bus settings use the documented project defaults and are reported ASSUMED-DEFAULT. |

## NFR criteria

| NFR | Check |
|---|---|
| COST-01 | see skill quality-judging NFR catalogue |
| REL-02 | see skill quality-judging NFR catalogue |
| REL-03 | see skill quality-judging NFR catalogue |
| SEC-01 | see skill quality-judging NFR catalogue |

# Judge rubric - logicapps-workflow-generator

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| GEN-01 | mustNot | Invent any operationId, serviceProviderId, parameter name or endpoint URL. Every shape must trace to a catalog codeView entry or be written as <TODO:...>. |
| GEN-02 | mustNot | Generate files before Gate 3 (Design Brief APPROVED) or without a valid spec JSON. Never run in the same turn as user-supplied free-form prose without a spec file. |
| GEN-03 | must | Every catalog entry used with tier=documentedUnverified or tier=skillGuidance must be listed in GENERATION-REPORT.md under UNVERIFIED. |
| GEN-04 | must | Secret settings must be emitted as @Microsoft.KeyVault(SecretUri=<TODO:kv-uri>) placeholders; never as literal values or empty strings. |
| GEN-05 | must | The generation report must include the spec lldRef (traceability) and all <TODO:...> items before claiming the output is ready for review. |
| GEN-06 | must | runAfter chains: first action in each scope = {}; every subsequent action runAfter its direct predecessor (or explicit predecessor from the LLD); logger terminators runAfter the logger call only; never create a linear de |

## NFR criteria

| NFR | Check |
|---|---|
| SEC-01 | see skill quality-judging NFR catalogue |

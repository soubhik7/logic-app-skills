# Judge rubric - logicapps-http-api

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| HTTP-01 | must | Top-level scopes literally Scope-Try / Scope-Catch (validator accepts Try/Catch too). wf-ado-ppt-generator uses a top-level Response_-_Error instead of a Catch scope - acceptable for a pure HTTP worker, keep it on [FAILED, TIMEDOUT]. |
| HTTP-02 | must | Trigger When_an_HTTP_request_is_received (Request/Http); child/orchestrator inputs carry a JSON schema with required; the public read API reads triggerOutputs()?['queries']. |
| HTTP-03 | must | Every path (success, validation 4xx, Catch 5xx) returns a Response; a missing Response leaves the caller hanging until the ~230 s gateway limit. |
| HTTP-04 | must | Catch listens to [FAILED, TIMEDOUT] (four ADO workflows list only FAILED). |
| HTTP-05 | must | Catch body always has runId = @workflow()?['run']?['name']; external callers get only a generic message + runId; result('Scope-Try') only between internal workflows. |
| HTTP-06 | must | Never expose the callback URL; the sig lives only in an APIM named value (Key Vault) and rotates with the trigger key. |
| HTTP-07 | must | Parallel appends to shared arrays are tolerated only when entries are keyed (index) and looked up later with Query; otherwise repetitions 1 (atomicity UNVERIFIED). |
| HTTP-08 | must | Build derived objects with chained Compose + setProperty (each step conditional on the optional input) instead of many variables. |
| HTTP-09 | must | Children reply with the same status codes so the parent can branch on statusCode. |
| HTTP-10 | must | Report gaps vs mandatory rules: no logger/Datadog calls exist; Foreach sources not coalesced; LeanIX Catch never responds. |
| HTTP-11 | must | Versioning (company standard): only HTTP-triggered workflows are versioned. A breaking contract change creates a new workflow with the suffix -v2, -v3 ... (v1 has no suffix) next to the old one; callers move over and the old version is retired by decision. Non-breaking changes stay in the same workflow. |

## NFR criteria

| NFR | Check |
|---|---|
| OBS-01 | see skill quality-judging NFR catalogue |
| SEC-02 | see skill quality-judging NFR catalogue |

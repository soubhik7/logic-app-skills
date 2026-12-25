<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Error Handling - decision tables

## ERR-DT-retry - Retry policy per action

| action | policy |
|---|---|
| Business HTTP (APIM) - Profile A | {"type":"fixed","count":5,"interval":"PT10S","httpStatusCodes":[429,500,502,503,504,408]} (httpStatusCodes UNVERIFIED property) - company standard: API connectivity failures retried 5 times, 10 s apart (P2F LLD s.19) |
| Logger HTTP | {"type":"none"} |
| ServiceProvider (SB/SFTP) - Profile A | default (exponential, 4 retries) - do not override without reason |
| Xslt / Compose / Variables | no retry (deterministic) |
| Profile B Http GET, ApiConnection reads, sql/Cosmos reads | currently none; idempotent reads should use fixed 3 x PT10S; writes may stay none if the run is re-runnable (D-n) |
| InvokeFunction | none |
| Workflow (child call) | no retry property; branch on statusCode in the parent |

## ERR-DT-runAfter - runAfter semantics

| shape | meaning |
|---|---|
| {"A": ["SUCCEEDED"]} | default |
| {"A": ["FAILED","TIMEDOUT"]} | error handler |
| {"A": ["SUCCEEDED","FAILED","TIMEDOUT","SKIPPED"]} | always run (cleanup/terminate) |
| multiple keys | AND - all predecessors must reach one of their listed states |

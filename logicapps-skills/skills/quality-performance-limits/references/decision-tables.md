<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Performance & Limits - decision tables

## PERF-DT-figures - Planning figures (verify)

| area | figure |
|---|---|
| Sync HTTP request/response | ~230 s inbound timeout on the Request trigger -> async (202 + queue) beyond this |
| Outbound HTTP timeout | default ~2 min per request unless limit.timeout; set explicit timeout |
| Stateful run duration | up to 90 days (configurable); Until default 1 h / 60 iterations - set limits |
| Foreach | up to 100k items per array; concurrency 1-50 |
| Message size | Service Bus Standard 256 KB, Premium up to 100 MB; Logic Apps content ~100 MB with chunking; big files -> claim-check |
| Actions per workflow | keep < ~40-100 for readability/designer performance |
| Variables | large arrays in variables are slow and copied; prefer Select/Query/Compose |
| Run history / storage | each action write costs storage transactions; stateless only if no run history needed (user approval) |

## PERF-DT-knobs - Throughput knobs

| knob | how |
|---|---|
| Trigger concurrency | host.json Runtime.Trigger.MaximumRunConcurrency + per-trigger runtimeConfiguration.concurrency.runs; set to what downstream can bear |
| Service Bus | maxConcurrentCalls, LockDuration >= worst-case run, MaxDeliveryCount, prefetch, duplicate detection |
| Foreach | sequential when order/variables matter; parallel repetitions only for independent items |
| Batching | aggregate small messages (P3); split huge batches |
| Chunking | contentTransfer Chunked for large HTTP bodies when the endpoint supports it |
| Throttling (429) | exponential backoff honouring Retry-After; cap concurrency; queue-level leveling |
| Scale | Standard plan WS1-3 elastic scale-out; always-ready instances for latency-sensitive Prod; all workflows share the plan (noisy neighbours) |
| Latency | avoid needless synchronous hops; logger fire-and-forget (retry none, isolated) |

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Complex Patterns - notes

## P3. Batching / aggregation

- Session-based: Service Bus with `RequiresSession` queue; trigger variant for sessions; one run per session. Needs new queue definition (`RequiresSession: true`) in all env `queue.json` - confirm with user.

## P4. Idempotency / duplicate handling

- SFTP uploads keep `overWriteFileIfExists: false`; file name embeds correlationId.

## P7. Validation chain

Ordered `If`s, each non-recoverable failure exits via the standard business-error branch (Complete -> Logger(Error) -> Terminate 400). Do not nest deeper than 3; flatten with a `Select` that produces an array of failed rules, then one `If` on `length(...) > 0` and log all rule failures in `error.stack`.

## P11. Ordering & throttling

Ordered processing: trigger `concurrency.runs: 1` (and sessions if per-key order). Throttle downstream: lower trigger concurrency, or `Foreach` repetitions; honour 429 via retryPolicy codes.

## P16. Per-item isolation with aggregated result

`Foreach` -> `Scope_<unit>` -> child/connector calls with `runAfter [Succeeded, Failed, TimedOut]` -> status check -> `AppendToArrayVariable errors { id, stage, details }`; sibling handler on `Scope_<unit>` Failed/TimedOut; after the loop `If length(errors)=0` -> `200` else `502` with `results` + `errors`. Details in `logicapps-http-api` section 5.

## P17. Parallel build, sequential publish

Phase A (parallel, `repetitions: 5`) fetches/transforms each unit into a keyed `specs` array; Phase B (`repetitions: 1`) publishes one at a time because each publish is a read-modify-write of the same blob (one deck per program). Use whenever concurrent writers target the same artifact.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Loops & Collections - notes

## Sequential and capped iteration (seen in `wf-ado-ir-fetch`)

- `"operationOptions": "Sequential"` is equivalent to `concurrency.repetitions: 1`; use one style per repo.

- Per-item isolation: `Scope_<unit>` + sibling `Append_error_*` / `Record_skipped_item` with `runAfter [Failed, TimedOut]`; the action after the loop uses `runAfter [Succeeded, Failed, TimedOut, Skipped]` so the summary is always produced.

- Zip two arrays: `Select` over `range(0, length(a))` with `a[item()]` and `if(less(item(), length(b)), b[item()], null)`.

- DB upsert loops use `repetitions: 5`; the inner "update the found row(s)" loop uses `1`.

## Until

- Paging variant (`stopLooping` boolean, `counter`, `nextPageUrl`, merge through a temp variable because `SetVariable` cannot reference itself): see `logicapps-watermark-paging`. The current paging workflows use `limit.count: 30` and never inspect why the loop ended.

## Query (Filter array)

Result: `body('Filter_Failed')`. This exact pattern is mandatory in `Catch` (see `logicapps-error-handling`).

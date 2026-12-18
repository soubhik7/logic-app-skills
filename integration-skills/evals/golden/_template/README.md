# Golden case template

Copy this folder to `evals/golden/<ID>/` (or run `tools/eval/New-GoldenCase.ps1` on an accepted build).

- `input/` - `lld.md`, `readiness-input.json`, `answers.json`, `spec.json`, `solution.json`
- `expected/` - the accepted build (workflows, connections, host.json, settings)
- `acceptance.json` - requirement -> expected outcome (the product-judge key)
- `case.json` - metadata; `reviewStatus` stays `baseline-unreviewed` until a person reviews `expected/` against the LLD (then `reviewed`, `reviewedBy`, `reviewedOn`)

Unreviewed cases count as no-regression checks only.

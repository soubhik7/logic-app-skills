# Golden case template

Copy this folder to `evals/golden/<ID>/` (or add a case from a saved project with the extension's golden-case command).

- `input/` - `lld.md` (and `answers.json` when the LLD's open questions were answered)
- `expected/` - the accepted build: `pipeline/<name>.json`, `trigger/`, `linkedService/`, `dataset/`, `globalParameters/`
- `acceptance.json` - requirement -> expected outcome (the product-judge key)
- `case.json` - metadata; `reviewStatus` stays `baseline-unreviewed` until a person reviews `expected/` against the LLD (then `reviewed`, `reviewedBy`, `reviewedOn`)

Unreviewed cases count as no-regression checks only.

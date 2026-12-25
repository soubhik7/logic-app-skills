# Outer-judge calibration set

The outer judge (`agents/outer-judge.agent.md`) counts only after it agrees with human labels on at least 90% of criteria (decision D8, rule JDG-06). This folder holds the human-labelled builds and the stored result.

```
cases/<id>/
  input/lld.md          the LLD the build was made from
  acceptance.json       product criteria (same shape as evals/golden/<id>/acceptance.json)
  artifacts/            the build to judge (workflows, connections, settings, Bicep, APIM ...)
  labels.json           the human labels - the judge never sees this file
result.json             written by tools/learn/Test-JudgeCalibration.ps1 -Write (do not edit by hand)
```

`labels.json`:

```json
{ "schemaVersion": 1, "id": "<id>", "labelledBy": "<person>", "labelledOn": "yyyy-mm-dd",
  "criteria": [ { "id": "ACC-01", "pass": true, "note": "why" } ] }
```

## What the set must contain
- At least 4 cases, with good builds (every criterion passes) and bad builds (some criteria fail), at least 20 labelled criteria and at least 5 of each label. Bad builds are real near-misses (a missing dead-letter path, a hard-coded queue name), not broken JSON.
- Labels from a named person (`labelledBy`); a second person reviews the labels of a bad build before it is added. Synthetic or masked data only.
- The `criteria` ids are the `acceptance.json` ids plus the NFR ids of skill `quality-judging` that apply.

## How a calibration run works
1. `pwsh tools/learn/Invoke-OuterJudge.ps1 -Mode Prepare -Source calibration -Out <dir>` writes blinded packets (labels left out) and `<dir>/blind-map.json`.
2. The judge runner gives each packet to agent `outer-judge` on the reasoning-tier model and saves its JSON answer as `<verdicts>/<packet label>.json` (workflow `.github/workflows/outer-loop.yml`).
3. `pwsh tools/learn/Test-JudgeCalibration.ps1 -Verdicts <verdicts> -BlindMap <dir>/blind-map.json -JudgeModel <id> -JudgeFamily <family> -BuilderFamily <family> -Write`.

`calibrated` needs `pass_agreement >= 0.9` and `fail_agreement >= 0.9` (a judge that passes everything must not calibrate), a different model family than the builder, and a set that meets the sizes above.

Without PowerShell, the extension folder has the same calculation and staleness check: `npm run harness -- calibration run --verdicts <dir> --blind-map <file> --judge-model <id> --judge-family <f> --builder-family <f> --write` and `npm run harness -- calibration status`. `calibration scaffold <case>` writes a `labels.json` with `pass: null` for a person to fill in. Null labels are refused. The extension's learning agent uses `judge-finding` signals only while this result is calibrated and current.

## When the result goes stale
`result.json` stores a hash of the judge agent, the verdict schema, the `quality-judging` references and this calibration set. Changing any of them, or running a different judge model, makes `Test-JudgeCalibration.ps1 -Check` and `Invoke-OuterJudge.ps1 -Mode Grade` refuse to count scores until the calibration is run again. Commit the new `result.json` in the PR that changes the judge.

Until a set exists and a result is stored, the outer judge answers `needs-human` and nothing from it feeds clustering.

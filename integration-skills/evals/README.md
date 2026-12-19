# Evaluation harness

Measures whether changes to the skills make LLD-to-Azure builds better or worse (backlog E6).

| Piece | What |
|---|---|
| `golden/<id>/` | Golden case: `input/` (`lld.md`, `spec.json` generator input, optional `solution.json`, `readiness-input.json`, `questions.json`, `answers.json`), `expected/` (workflow.json, connections, settings), `acceptance.json` (requirement -> expected outcome, the product-judge key). `case.json` holds the metadata and the **review status**. Copy `golden/_template/` to add a case. |
| `tools/eval/New-GoldenCase.ps1` | Creates or refreshes a case from an existing build. |
| `tools/eval/Invoke-ReadinessMutations.ps1` | Degrades each FOUND readiness fact and checks the gate asks about exactly that fact (question recall, false-question rate). |
| `tools/eval/Compare-WorkflowStructure.ps1` | Structural diff of two projects (trigger, action kinds, names, runAfter edges, connections, settings), % match. |
| `skills/governance-grounding/scripts/Test-LiteralProvenance.ps1` | Counts literals that trace to nothing (INVENTED). |
| `tools/eval/Invoke-SkillsEval.ps1` | Runs all of the above per case, writes `results/last-run.json`, compares with `baseline.json`, exit 1 on regression. CI runs it (`governance/*/skills-central-ci.yml`). |

## Review status
Cases start as `baseline-unreviewed`: the expected output is the build as it was generated, so the structural match proves
**no regression**, not correctness. A person must review `expected/` against `lld.md` and set `reviewStatus` to `reviewed`
(plus `reviewedBy`, `reviewedOn`) in `case.json`. Keep it with `New-GoldenCase.ps1 -Force -KeepReview` when refreshing.

## Updating the baseline
After an intentional change run `tools/eval/Invoke-SkillsEval.ps1 -UpdateBaseline`, read the diff of `baseline.json` in the pull request
and justify every number that got worse.

## Measuring the VS Code extension's build

The baseline above measures the PowerShell build path. The extension's own accuracy is measured the same way, per golden case:

1. In an empty workspace, open the Logic App Builder, add `golden/<id>/input/lld.md` (and any sample documents the case lists), answer the questions from `input/answers.json` if there is one, and run **Analyze**, then **Full auto build** (Settings → Build controls as you want them measured; note the model).
2. Compare the saved project with the expected one:
   `pwsh -NoProfile -File tools/eval/Compare-WorkflowStructure.ps1 -Expected evals/golden/<id>/expected -Actual <workspace>/src/<project>`
3. Count invented literals: `pwsh -NoProfile -File skills/governance-grounding/scripts/Test-LiteralProvenance.ps1 -Project <workspace>/src/<project> -Lld evals/golden/<id>/input/lld.md`, and read the run summary (TODOs, errors, steps to check first, skipped items) and `GENERATION-REPORT-<workflow>.md`.

The numbers mean accuracy only for cases whose `reviewStatus` is `reviewed` (a person confirmed the expected output); against an unreviewed case they show agreement with an earlier build.

## Not measured yet
- **Extraction** (an agent turning real LLD text into readiness findings): needs an agent run; the mutation test covers the
  fact catalogue and question generation only.
- **Workflow unit tests with mocked connectors** (B-605, blocked on B-414).
- **Sandbox deploy smoke test** (B-608, optional).
- Corpus coverage: file-to-queue and pub-sub (Lucernex), api-to-queue and pub-sub (Teta). No sync-proxy case yet: the magento
  reference build is not in this repository (B-602 open). Teta's readiness input was extracted by an agent from its LLD (4 BLOCKER + 7 MINOR open) and is also unreviewed.

## Layout (3.0.0)

| Folder | What |
|---|---|
| `golden/` | End-to-end golden cases (`_template/` to add one) |
| `baseline-activation.json` | Offline activation baseline per skill (`tools/eval/skill_evals.py activation --update-baseline`); CI fails when a skill regresses by > 0.1 |
| `baseline.json` | Committed baseline for `tools/eval/Invoke-SkillsEval.ps1` |
| `results/` | Run output (git-ignored) |

## Outer judge

`judges/calibration/` holds the human-labelled builds and the stored calibration result (`judges/calibration/README.md`); `regressions/` holds one guard per fixed failure (`regressions/README.md`). `tools/eval/Invoke-SkillsEval.ps1` is unchanged: it measures with scripts, the outer judge (`tools/learn/`) measures with a calibrated model and feeds failure clustering. Accepted builds are added as golden cases with `tools/eval/New-GoldenCase.ps1`; both read them.

Per-skill evals live in `skills/<name>/evals/` (activation, product, nfr, rubric, fixtures) and are not synced to projects.

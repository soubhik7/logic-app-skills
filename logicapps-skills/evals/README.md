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

## Golden rebuild in the extension's learning gate

The VS Code extension's learning agent cannot run PowerShell, so its gate has its own rebuild (`logicapps-extension/src/learning/goldenRebuild.ts`). It sits alongside `Invoke-SkillsEval.ps1`, which CI keeps running.

- Every `expected/<wf>/workflow.json` is rebuilt step by step through the extension's catalog assembly (`assemblyPlan` + `assemble`). This is done with the current skills and with the candidate change, using the values of the golden step, as a model that read the LLD perfectly would give them. Steps no catalog entry can build (scopes, steps without an entry) are copied as they are.
- Measured per case: structure match (the `Compare-WorkflowStructure.ps1` formula), golden values reproduced per step built from the catalog, steps built from the catalog, invented literals (the strict categories of `Test-LiteralProvenance.ps1`, plus entity and URL values), TODOs and validator errors. Literal evidence is the LLD, `answers.json` and the **baseline** skills text, so a candidate cannot ground its own invented value.
- The gate blocks any regression and reports improvements. The numbers go into the proposal (`## Before / after — golden rebuild`) and the release record.
- What it does not measure: how well a model reads an LLD. The values are taken from the golden workflow. The rebuild isolates the effect of a skills change, which is what the learning agent changes.

Sign-off from the extension folder: `npm run harness -- golden review <id> --by "<name>"` (at the root of the repository `npm run harness -- logicapps golden review …`, see `docs/harness-start-here.md` there). This stores `reviewHash`, a hash of `expected/`, the LLD and `acceptance.json`. Any later edit makes the review **stale** until someone signs it off again. The hub policy's `minReviewedGolden` (default 5) is the number of signed-off cases a learned change needs before it may publish itself.

`npm run harness -- golden add <id> --lld <file> --project <dir>` adds a case from a saved project (for example a workflow fixed and deployed by hand). It starts unreviewed. Use masked or synthetic data only.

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
| `baseline-rebuild.json` | How well the extension rebuilds every golden step with these skills. `npm run harness -- logicapps golden check` compares with it; `golden baseline` writes it |
| `baseline-prompts.json` | Size of the prompts that build the golden steps, and the mandatory rules that fit none. `npm run harness -- logicapps prompts check` compares with it; `prompts baseline` writes it |
| `results/` | Run output (git-ignored) |

## Outer judge

`judges/calibration/` holds the human-labelled builds and the stored calibration result (`judges/calibration/README.md`); `regressions/` holds one guard per fixed failure (`regressions/README.md`). `tools/eval/Invoke-SkillsEval.ps1` is unchanged: it measures with scripts, the outer judge (`tools/learn/`) measures with a calibrated model and feeds failure clustering. Accepted builds are added as golden cases with `tools/eval/New-GoldenCase.ps1`; both read them.

Per-skill evals live in `skills/<name>/evals/` (activation, product, nfr, rubric, fixtures) and are not synced to projects.

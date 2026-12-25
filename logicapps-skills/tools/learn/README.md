# Outer-loop tooling (steps 8-9)

Central repo only (not synced to projects). The outer loop never calls a model itself: the judge model runs behind a runner you configure (`.github/workflows/outer-loop.yml`), and these tools prepare what it sees, check what it answers, and turn confirmed failures into proposals.

```
project repos --Get-LedgerRuns--> sampled builds ---+
golden cases (evals/golden) ------------------------+--> Invoke-OuterJudge -Mode Prepare  (blinded packets)
                                                            |  judge runner: agent outer-judge on a reasoning model
                                                            v
 evals/judges/calibration --Test-JudgeCalibration--> Invoke-OuterJudge -Mode Grade  (counts only if calibrated)
                                                            v
                         Group-Failures --> learning/failure-clusters/FC-*.json|md
                                                            v
                         New-SkillChangeProposal --> learning/proposals/SP-*.md (+ evals/regressions/*.json, optional draft PR)
```

| Tool | What it does |
|---|---|
| `Get-LedgerRuns.ps1` | Reads `.ledger/runs.jsonl`, `decisions.md` counts and the last `reconciliation.md` of project repos; with `-ExportBuilds` copies sampled builds (LLD, `acceptance.json`, artifacts) for the judge. Read-only on the projects. |
| `Test-JudgeCalibration.ps1` | Compares the judge's verdicts on the human-labelled set (`evals/judges/calibration/`) with the labels. `calibrated` = `pass_agreement >= 0.9` and `fail_agreement >= 0.9`, enough cases and labels, judge and builder from different model families. `-Write` stores `result.json` with a hash of everything the scores depend on; `-Check` tells whether the stored result is still valid for a model. |
| `Invoke-OuterJudge.ps1` | `-Mode Prepare`: blinded packets (`lld.md`, `criteria.json`, `artifacts/`) for golden cases, sampled builds or the calibration set; the label-to-case map stays out of the packets folder. `-Mode Grade`: checks the verdicts, **refuses to count them (exit 3) unless the judge is calibrated for this model and these inputs**, recomputes each case verdict, writes `run.json`, and fails (exit 1) when a guarded regression is back. |
| `Group-Failures.ps1` | One cluster per `<skill>/<rule-id>` (or per criterion when the judge says `gap`). Idempotent per run + build + criterion. Ready for a proposal at `-MinBuilds` distinct builds (default 2); `baseline-unreviewed` golden cases do not count toward it. |
| `New-SkillChangeProposal.ps1` | Drafts `SP-<date>-<slug>.md` (CORRECTION when the rule exists, AMEND for a gap) as `DRAFT-UNVERIFIED`, writes a regression guard for each golden case in the cluster, links the cluster. `-CreateBranch` makes `proposal/<SP>` and commits only those files; `-OpenPr` pushes and opens a **draft** PR. |
| `OuterLoopLib.ps1` | Shared helpers (not a command). |

Tests: `pwsh -NoProfile -File tests/learn/Test-OuterLoop.ps1` (no model is called; required in `ci.yml`).

## What the tools do not do

- They never edit `skills/**/assets/rules.json`, `SKILL.md`, the catalog or the manifest. The SP carries the problem and the evidence; the rule change is written on the proposal branch and approved by a skill owner (LRN-01, GOV-01, GOV-06).
- A judge verdict is data. Attribution is trusted only when `<skill>/<rule-id>` exists in `skills/*/assets/rules.json`, otherwise it becomes `gap`; criteria the packet did not ask for are dropped; evidence is masked for secrets and personal data, cut to 300 characters and quoted in the SP as something to verify, not as proof.
- An SP made here starts as `DRAFT-UNVERIFIED`: nobody has reproduced the failure yet.
- A regression guard is informational until the fixing PR sets `"guarding": true` (`evals/regressions/README.md`).

## Setting it up

1. Label the calibration set (`evals/judges/calibration/README.md`): at least 4 builds, good and bad, 20 criteria, by a named person.
2. Write the judge runner (a `tools/**.ps1` that gives each packet to agent `outer-judge` on the reasoning-tier model and saves its JSON answer as `<Verdicts>/<packet label>.json`) and set the repository variables listed in `outer-loop.yml`.
3. Run the workflow with `action=calibrate`, commit the `result.json` it uploads.
4. Run it with `action=judge` (add `propose=true` for draft PRs).

## Not built yet

- The judge runner itself (model, endpoint and key are a CI decision, decision D8).
- The calibration set (needs human labels).
- The agent-vs-merged diff and a collector for the cloud agent (it discards `.ledger/`; its source is the PR).
- Sampled real builds in CI: `Get-LedgerRuns.ps1 -ExportBuilds` and `Invoke-OuterJudge.ps1 -Source builds` work, the workflow judges golden cases only.
- Golden cases still need `acceptance.json` rows (the two existing ones have none), so product criteria are empty until a person writes them; only NFR criteria are judged until then.
- Promotion of repeated decisions to candidate standards (`learning/promoted-decisions/`, step 7).

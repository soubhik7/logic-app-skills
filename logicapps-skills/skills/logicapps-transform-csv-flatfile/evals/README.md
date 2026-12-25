# Evals - logicapps-transform-csv-flatfile

Not synced to project repos (central only). Run with `pwsh -NoProfile -File tools/eval/Invoke-SkillEvals.ps1 <command>`.

| Type | File | How it is graded |
|---|---|---|
| Activation | `activation.json` | `activation`: offline proxy (TF-IDF on skill descriptions, target in top 3 / not top 1). Real pick rate: run each prompt through Copilot (CLI or cloud agent) and record which skills loaded - not automated yet. |
| Product | - (not yet: core skills first) | `grade --skill logicapps-transform-csv-flatfile --case <id> --candidate <agent output folder>`: deterministic graders first, then the judge rubric (`rubric.md`). `tools` runs the cases marked `mode: tool` without a model. |
| NFR | - | per NFR id (skill `quality-judging` catalogue): static graders, run with the product case they apply to |
| Uplift | same cases | run each product case twice - with and without this skill available - and compare grader pass counts and judge scores (judges are blind to which run is which) |
| Stability | same cases | 3-5 runs of the same case; report the spread of pass counts |

Fixtures: `fixtures/<case>/good|bad/` - `selftest` proves the graders pass on good and fail on bad output.
Generated sets start as `reviewStatus: draft`; a skill owner reviews them before they gate releases.

# Changelog

## Unreleased

- **Fixed: the trigger of one pipeline was held against the triggers of all.** A value the analysis gives for the whole design and pins to the trigger (the folder `pl-Load` waits for) was reported as missing on the schedule trigger of the pipeline beside it (FACT-MISSING). The pin now counts only where the trigger takes the value.
- **Fixed: the hub of the wrong product.** Configure accepted a repository that holds only the skills of Logic Apps. A hub now has to hold this builder's own catalog.

**The learning agent keeps the prompts small, and learns only what the AI will read.**

- **Prompt size is part of the gate.** It puts the build prompts of the golden steps together with the old and with the new skills. A change that pushes a mandatory rule out of them is refused, and so is growth over the limit (`maxPromptGrowthPct` in the hub policy, 3% for all learned releases since a person last released the skills).
- **A lesson has to reach the AI.** A rule learned into a skill whose text was already full was stored and never shown. It is refused now, and the agent is told how much room each skill has. Notes and anti-patterns do not count as learned, because no prompt shows them.
- **Told why, and allowed one correction.** A proposal the checks refuse goes back to the AI once with the reasons (`maxRepairs` in the hub policy, 0 to 3).
- **A failed AI call no longer parks a signal.** It is tried again on the next runs, three times at most. Signals over the limit of a run stay in the report and come next.
- **No AI call for what no skill edit can solve.** The report names who can act instead: the maintainers of the extension or the skill owners. `npm run harness -- improve list` at the root of the repository collects these.
- **What a run cost** (requests and tokens) is shown with its result.
- **Golden cases without acceptance criteria** are named, in the harness and when a case is signed off.
- **Fixed: values of a design in shared observations.** The message of a check can quote a value of the LLD. It is taken out before an observation is written, and again when an older one is read.
- **Fixed: an update of the managed skills** removed the copy in use before the new one was in its place. When the last step failed, there was none.
- **The same learning code as the Logic App builder** (`docs/harness-start-here.md`). 19 of its 25 files had drifted apart. With it come the review branch for a change that waits for an owner, the way to create the hub policy, and the hint that says what the signals of a run wait for. What differs between the two is in `src/learning/domain.ts`.
- **Fixed: the golden check of the learning gate** looked for files that Data Factory cases do not have, so it never found anything. It reads the pipelines and their triggers now.

## 1.0.2

First release of **ADF Pipeline Builder**, the Azure Data Factory sibling of the Logic App Workflow Builder. It is built from the same code base, so the builder, canvas, AI engines, privacy layer, learning loop and chat participant work the same way; what changes is what is built and which skills ground it.

- **Output.** A pipeline is written as `src/<project>/pipeline/<name>.json` (`{ name, properties: { activities … } }`) with its trigger in `trigger/<name>.json` and the global parameters it reads in `globalParameters/<project>.json`. Linked services and datasets are read for naming conventions. Older versions move to `<project>.versions/<pipeline>/v<N>/` (the trigger that starts the pipeline moves with it), beside the project, so they are not deployed.
- **Skills.** The bundled `adf-skills/` pack holds 32 skills and 94 catalog entries (23 activities, 4 triggers, linked services, datasets, patterns, expressions, standards). Catalog evidence is documentation based (`coreWdl` / `documentedUnverified`); no entry is `verifiedInRepo` yet.
- **Canvas and model.** Activities that hold others (ForEach, IfCondition, Switch, Until) are containers on the canvas, `dependsOn` is shown as run-after lines, and a failure handler is an activity that runs after `FAILED` / `COMPLETED`.
- **Checks.** Rules for expressions (`@activity('X').output`, `@pipeline().globalParameters.X`), WebActivity secrets (`ACT-05`), timeouts and retries, names, triggers (at most one per pipeline in the builder) and failure handling. The unit test case matrix covers branches, loops and failure handlers.
- **Learning loop and golden cases.** The same eval gate and golden rebuild as the Logic App extension. The pack ships two synthetic golden cases (`ADF-GC-001`, `ADF-GC-002`) that start unreviewed: they guard against regressions but are not ground truth until a named person signs them off.
- **ADF Studio look.** The webview follows the Azure Data Factory authoring UI: a "Microsoft Azure | Data Factory" top bar, a pipeline tab with an unsaved dot, a Save / Validate / trigger / `{} Code` toolbar, an **Activities** pane (search and collapsible groups), and a left-to-right canvas with grey header-strip cards and green / red / blue / grey dependency links. Activities that hold others show "Activities (n)", "True / False" and case rows that open the scope, with a breadcrumb back. The Activities pane asks the AI for that activity instead of inserting a template. Not carried over: drag-to-move, scope collapse and per-link "+"; ADF's Properties pane, bottom Parameters / Variables / Output panel, Debug and Save as template are not built.
- **Tests.** 463 tests (462 pass, 1 environment-specific skip); typecheck is clean; the headless-browser UI smoke test (`test/ui/ui-smoke.mjs`) is updated to the ADF canvas.

Known gaps: translations other than English may still say "workflow"; the `accent.azure` preset has an English label only; the webview reuses the Logic App icon art for some steps; no PowerShell validator ships (`validate-adf.ps1`).

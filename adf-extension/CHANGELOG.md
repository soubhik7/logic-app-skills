# Changelog

## Unreleased

**A whole project, not only a pipeline.** Learned from the export of a solution that is in use; nothing of that export is in this repository.

- **Linked services and datasets are generated.** Saving a pipeline also writes `src/<project>/linkedService/<name>.json` and `src/<project>/dataset/<name>.json` for what the pipeline uses and the project does not have yet. Files that exist are never changed. Secrets are Key Vault references, and what the design does not say is a `<TODO:…>`.
- **One order everywhere: linked service → dataset → trigger → pipeline.** Files are written in it, a saved project is checked in it (new section *Project check* in the generation report), and golden cases are evaluated in it. The check names missing files, parameters that are not declared or not passed, secrets in plain text, integration runtimes without a file and triggers that start nothing.
- **Nothing half-written.** When a file of a save cannot be written, the new files of that save are removed again.
- **Secrets in the run history.** A Web activity that reads a Key Vault secret without secure output, or sends it on without secure input, is a warning (ACT-15).
- **Shared logging pipelines** (called with Execute Pipeline) count as logging, so ERR-06 no longer asks for a failure handler on them.
- **Fixed: a body or header that is one expression** is written as an expression object, the way ADF Studio exports it.

**The same builder as for Logic Apps.** Screen, token saving, accuracy checks and features now match the Logic App Workflow Builder. What only exists in Logic Apps has its Data Factory counterpart.

*Screen*

- **The designer is the Logic App Builder's.** The pipeline runs from top to bottom, with brand-coloured cards, containers you can fold, a "+" on every connector (add an activity, a parallel branch, paste), drag to move, badges, notes, search, multi-select and a minimap.
- **Failure paths are drawn where they start.** An activity that runs after a failure gets a dashed lane beside the way that goes on after success, with a light for each outcome it waits for. A path that watches several activities is drawn at the end and names them.
- **Pipeline | ADF Studio | Code.** The earlier left-to-right canvas with the Activities pane is the second view. The "Microsoft Azure | Data Factory" bar on top is gone; the header is the same in both builders.
- **Badges and settings of Data Factory.** A card shows its datasets or linked service, secure input or output, and *Inactive*. The panel can deactivate an activity (*Mark the activity as*) and set user properties.
- **Languages.** All ten say pipeline and activity instead of workflow and action.
- **Fixed: in a window narrower than about 580 pixels** the canvas buttons were cut off on the right. They wrap now.

*Fewer tokens*

- **A template per step** (`build.stepTemplates`). The LLD is read once. Each step is then asked for with its own template, the sections it cites and a compact view of the pipeline instead of the whole LLD.
- **Several steps per request** (`build.prepareAhead`). Up to 8 connected steps are prepared together and decided one at a time.
- **No repeated requests at the end**, when every outline item is decided.
- **Context windows, prices and the pipeline JSON** are recognised by the token tracker for the same engines and models as in the Logic App Builder.
- **The quality judge reads up to 8,000 characters of the design** (it saw only the pipeline JSON before, so limits, logging and naming had no evidence). This costs up to that much more for each judged save; `JUDGE_DESIGN_CHARS` in `src/learning/domain.ts` sets it.

*Accuracy*

- **What happens when an activity fails is worked out in code** (ERR-01, ERR-03, ERR-06). Each activity is made to fail once. The checks name a run that would still end as Succeeded, a failure nobody handles, and a handler that waits for several activities and can never run. Missing Fail steps are added to the outline.
- **One definition for type, format and check** (`src/shared/schema.ts`). Every engine's answer is checked against it.
- **Checked templates.** An input must come from the trigger, an earlier step, a parameter or a listed component. What the LLD does not say becomes a question.
- **Every open question comes with a recommended answer** in Data Factory terms. BLOCKER questions are still confirmed one by one.
- **Fixed: a policy given as a setting or in parts** (`policy.retry`) did not reach the activity.
- **Fixed: catalog defaults** that were filled in are reported.
- **Fixed: user properties given as an object** are written as the list Data Factory expects.
- **Fixed: a variable written in another letter case** was reported as missing.
- **Fixed: the generation report** named a script and a skill that do not exist here.

*Engines*

- **Claude (signed in on this computer)**: uses Claude Code with an API account or a cloud provider, without a key in the builder. A claude.ai plan is refused.

*Tests*

- The UI test runs its sections side by side in several browsers (about one minute) and takes `--only <section>`.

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

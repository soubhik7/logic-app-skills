# Changelog

## Unreleased

**Security audit of 2026-12-29.**

- **Hostile documents can no longer freeze VS Code.** A few hundred KB of unclosed tags, or one very long line, in a guideline page, Word, Excel, PowerPoint, Visio or draw.io file kept the readers and the redactor busy for minutes. They now read a text once; what they return is the same.
- **Limits on unpacking.** Compressed diagrams (32 MB), the skills archive (512 MB) and the columns of a sheet (16,384, Excel's own limit). A tiny file could fill the memory before.
- **A guideline file that links out of the workspace** is not read, and a hub repository, branch or folder cannot contain `..`.
- **Build tools updated:** `cross-spawn` (critical) and `minimatch` (low) advisories; a wrong version in the lock file that hid one package from `npm audit` is corrected. None of them ships in the extension.

**Step templates: the LLD is read once, and every step is built from its own template.**

- **A template per step** (`build.stepTemplates`). The analysis writes down why each step exists, what it needs and from where, what it gives, its error handling and every LLD section about it. A recommendation gets that template, the sections it cites and a compact view of the workflow instead of the whole LLD.
- **Checked in code.** An input must come from the trigger, an earlier step, a setting or a listed component; cited sections and catalog ids must exist. Mistakes go back to the AI once in one small request. What the LLD does not say becomes a question instead of a guess.
- **One approval per workflow.** The outline shows the templates; building asks for approval when they have not been approved. A new analysis asks again.
- **One definition for type, format and check** (`src/shared/schema.ts`). The analysis format is now enforced on Claude and Gemini, and every engine's answer is checked against it. A schema one request cannot use no longer switches the others off.
- **Several steps per request, step by step** (`build.prepareAhead`). One request prepares up to 8 connected steps, decided one at a time. After a change only the steps that depend on it are asked for again.
- **No repeated requests at the end.** When every outline item is decided and no catalog entry fits what is left, the AI is not asked again; full auto finishes and notes it as an open question.

**The generated workflow follows the LLD, and the checks say so honestly.** Found by validating a generated invoice workflow (Service Bus to partner API) that the tool reported without errors.

- **Every path settles the message (ERR-04).** A branch of a peek-lock workflow that neither completes nor dead-letters the message is found in code. While building, the missing steps are added to the outline with what the LLD says about that outcome; if the workflow still has such a path at the end, it is an error.
- **Fixed: a fact reference in a property name** (`"{{F12}}": …` as an HTTP header) was not replaced. One that is left anywhere is now an error.
- **Fixed: limits and variables the LLD states once** (trigger concurrency, tracked properties, variables) were missing from a step's prompt, because no step cites their section. A short LLD goes whole again. A longer one brings up to 2,500 characters of the sections no step cites.
- **Tracked properties** can be set on every trigger and action built from the catalog. It is an error when one reads another step's data or sits on a secured step, and a warning when the LLD asks for one that no step has.
- **The trigger's data.** After the trigger is built, each step's prompt names what the trigger gives (`contentData`, `lockToken`, …).
- **Fewer false questions and warnings.** Not asked: a map or queue name the LLD gives under another word, the name of a variable. Not flagged: the platform's own fields (`lockToken`), a value the step works out in an expression, a setting another fact names.
- **Fixed: the trigger of one workflow was held against the triggers of all.** A value the analysis gives for the whole design and pins to the trigger (the queue `wf-…Process` listens to) made the HTTP trigger of the workflow beside it "lack" a queue name (FACT-MISSING), and the step that sends to that queue was not shown the name. The pin now counts only where the trigger takes the value. Found by the improvement loop in shared observations.
- **Duplicates.** When a redelivered message could create something twice and the LLD does not say what prevents it, the engineer is asked.
- **No step twice.** A leftover step of an earlier outline is not built again. Variables go into the action the skeleton already has.
- **Judges.** The quality judge now gets what the design decided (it saw only `workflow.json` before, so most criteria failed for lack of evidence) and whether every app setting is in every environment file. Both judges get the engineer's answers. The criteria did not change. The log names the criteria that did not pass.
- **What the Catch sees (ERR-03).** `result('Try')` lists only the direct actions of the scope, so a failure inside a condition had no reason and description. The Catch step is told how to read such an action, and a workflow that misses one gets a warning.
- **Names.** The quality judge gets the project's naming standard and the names the skeleton gives.
- **Fixed: a tracked property written with its value** ("orderNumber = messageId of the message") was not recognised, so nothing noticed when a step left it out.
- **Fixed: a setting written twice into its own path** (`limit.timeout.limit.timeout`), when the AI repeated the catalog's example form around the value. The prompt now shows the value alone, and an object where one value belongs is an error.
- **Fixed: a TODO instead of a name the LLD gives in a table.** When the AI read a whole row as one value ("CorrelationId, string, messageId of the message"), it did not count as found. The value is now the first cell, and the others are shown as detail.
- **A failed HTTP call goes to the Catch** (BIA-06). The analysis no longer adds a status check after the call.

**Every open question comes with a recommended answer.**

- **In full, under the question**, for components too. *Use this answer* saves it, *Edit first* copies it into the field, and *Use all recommended answers* saves the rest of a list. BLOCKER questions are left out of that: each is confirmed on its own.
- **A proposal, not a fact.** The analysis writes it from the documents and marks what it assumes. Questions the tool asks itself, and outlines saved earlier, get one from fixed rules. The build does not use the one of a component until it is accepted. Whether a workflow is missing has no recommendation: that is a decision about the scope.
- **Fewer questions.** Not asked any more: how a step is built, how a queue or a Key Vault is called, a component the documents describe fully, the method of a step called "POST …".

**One repository for Logic Apps and Data Factory.**

- **A renamed skills folder is followed.** When a sync no longer finds the hub in the folder of the setting, and the same repository has the skills under their other name (`integration-skills` is now `logicapps-skills`), the setting is changed and a message says so. Before, the builder stayed on the skills of its last sync.
- **What a team shared under the old name still counts**: signals, runs and the learning state on the data branch.
- **Fixed: the hub of the wrong product.** In a repository that holds the skills of both, Configure could connect this builder to those of Data Factory. A hub now has to hold this builder's own catalog.

**The learning agent on a GitHub hub: a branch instead of a dead end.**

- **Fixed: "Open the hub policy" led to GitHub's 404 page** when the hub has no `learning/policy.json`. The button now says "Create the hub policy": you pick the values, and the file goes to a new `learning/policy-…` branch with a pull request. One that still waits is opened again. Nothing is merged by the extension.
- **A change that waits for an owner gets its review branch.** A learned change that passed every eval but needs an owner (approval mode, risk, too few signed-off golden cases) is pushed to a `learning/…` branch with a pull request that is never merged automatically. It used to stay in the data branch, where nobody could merge it. A folder hub still keeps a proposal.
- **The hint after a run is right.** It blamed the number of users even when the signals waited for something else. It now counts what they wait for: a judge calibration, more builds, or more users.
- **An account that may only read the hub** gets that as the message, instead of "404 Not Found".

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
- **One harness for both builders** (`docs/harness-start-here.md`). The learning code is the same in this extension and in the ADF Pipeline Builder; what differs is in `src/learning/domain.ts`. New commands: `gate` checks a skills change made by hand, `prompts` measures the build prompts, `findings` lists what should get better. A mistyped option is an error now; it used to be ignored.

**Full auto shows where it is.**

- **The bar counts steps.** It only counted finished workflows, so with one workflow it stood still until the end. Solid is what is decided; the moving part is what the running request is for, which is named below the bar.
- **Live counts.** Steps and TODOs of the workflow being built go up with each step, and saving and judging are shown as such.
- **Clocks** for the run and for the running request, also while the LLD is read and while the next step is chosen.

**Cost for Claude Code and IBM Bob in the token panel.**

- **Claude Code** reports the cost of each call and the model that answered; both are shown. It is the Anthropic list price: a claude.ai plan is not billed per request. A version without that figure is priced by its tokens.
- **IBM Bob** reports the cost of each run (`stats.session_costs`), converted at 0.50 USD per Bobcoin. The forecast uses the average of the latest steps.
- **Calls already recorded without a price** in the current session get one when it is known. Earlier sessions stay as they were.
- **Judge prompts** are split into their parts like the others. New prices: Claude Opus 5.6 and Sonnet 5.6.

**Smoother, and the same on Windows, macOS and Linux.**

- **Glass themes** scroll at the full frame rate without a fast graphics card (about half before): only the side sheet is blurred.
- **Idle build page:** the glow of the active place is no longer painted again on every frame.
- **Dropdowns** have one look on every system. Room for the scrollbar is kept free, so opening a section does not move the page sideways, and scrollbars take the colours of the theme.
- **Workbench: Reduce Motion** of VS Code is respected, not only the setting of the system.

**Claude without a key, through Claude Code.**

- **New engine: Claude (signed in on this computer).** It runs the installed Claude Code program (command line or extension) with the sign-in it already has. Like IBM Bob it is text only: every tool, MCP server, skill, hook and plugin is off, in an empty temporary folder that is deleted afterwards. The builder never reads or stores the sign-in, and API keys in the environment are not passed on. The fixed part of a prompt is cached between steps.
- **Which sign-ins.** An API account or a cloud provider (Bedrock, Google Cloud, Foundry). A claude.ai plan is refused, because Anthropic does not let other products use one.
- **Setting** `logicAppBuilder.claudeCode.path`, for a program that is not found by itself.

**Fewer and smaller AI requests, and fewer lost or wrong values.**

- **Full auto build in units.** Connected outline items that go into the same container (at most 8) are recommended in one request. Each item is still checked on its own; one that does not fit is asked for alone and the others are kept. `build.planFirst` = `auto` now covers every model except the small ones.
- **Smaller requests.** Only the catalog entries a step needs are sent. For engines without prompt caching, LLDs over 8,000 characters are sent as sections. A slim answer that names another catalog entry is asked again with that entry instead of the full prompt.
- **Small corrections.** `build.autoFix` sends only the step, its findings and the allowed names, and also works step by step. Placement is corrected without an AI call where the right place is known.
- **Fixed: lost properties.** A definition with properties the catalog entry does not list (such as `trackedProperties`) is kept as written instead of being rebuilt without them.
- **Fixed: hidden values in repair requests.** They are masked before the request and put back into the answer.
- **Fact checks** also compare app setting names, and a missing fact is shown on the recommendation.
- **Build totals.** The output log prints one line per workflow: requests, repeated asks, cache answers, tokens, TODOs and errors.

**The shared skills hub finds itself on GitHub.**

- **Configure** on the Learning card (and **Logic App Builder: Find Skills Hub on GitHub…**) now looks for the hub instead of opening the settings. It checks the hub settings, the GitHub remotes of the workspace's Git clones (read from `.git/config`; git is not run) and, when those find nothing, the repositories of the GitHub accounts signed in to VS Code whose names look like a hub. A repository counts as a hub when it has a folder with `skills-manifest.json` next to `skills/`, at its root or in a folder such as `integration-skills/`. Branch, folder and account are filled in for you.
- **Fallback: account, then repository.** When nothing is found, or under *Choose a GitHub account and repository…*, you pick one of the GitHub accounts signed in to VS Code (or sign in with another), then one of that account's repositories (names like a hub first, *Enter owner/repo…* for any other). A repository without a hub keeps the list open.
- **Use it.** While the hub is not connected (for example a folder hub with no `skills/` folder), a hub checked out in the workspace's GitHub clone is shown on the card with a one-click **Use it**. **Find on GitHub** sits next to **Retry** on a hub error.
- **Safety.** Only VS Code's own GitHub sign-in is used (the one GitHub Copilot uses). While looking, the finder uses only sessions this extension was already allowed and asks for nothing; VS Code asks for consent only for the account you pick. The token goes to `api.github.com` only: page links are built locally, and a redirect elsewhere is refused. Every owner/repo, branch, folder and login is checked against GitHub's name rules before it is used in a URL or saved. An untrusted workspace never suggests its own repository, and nothing is applied without a click. The settings are written where they are already set (workspace or user settings) and sync once, after the last one is saved.

**Self-improvement harness: the skills learn only what they can be measured to keep.**

- **Golden rebuild gate.** The learning gate now rebuilds every golden workflow through the catalog assembly, with the current skills and with the candidate (`src/learning/goldenRebuild.ts`). The step values come from the golden workflow, so only the skills change. The change is blocked if structure match drops (a port of `Compare-WorkflowStructure.ps1`), if a step is no longer built from the catalog, if a step reproduces less of its golden values, or if invented literals (a port of `Test-LiteralProvenance.ps1`, with the baseline skills as evidence), TODOs or validator errors increase. Improvements are reported too.
- **Before/after numbers** go with every proposal (`## Before / after — golden rebuild`), the pull request body and the release record (`learning/releases/<v>.json` → `golden`).
- **Tamper-evident golden sign-off** (`src/learning/goldenCases.ts`). `reviewedBy`, `reviewedOn` and a `reviewHash` over `expected/`, the LLD and `acceptance.json`. A later edit makes the review *stale*. A case marked `reviewed` without a name does not count.
- **Policy `minReviewedGolden`** (default 5). With fewer signed-off golden cases, a passing learned change waits for a skill owner instead of publishing itself. Test hubs and existing hub policies without the field get the default.
- **Judge calibration enforced in the extension (JDG-06).** `judge-finding` clusters were turned into proposals without any calibration check. They are now ineligible unless `evals/judges/calibration/result.json` is calibrated (pass and fail agreement ≥ 0.9, a different model family than the builder) and current: its `inputsSha` matches, computed the same way as `Get-JudgeInputsSha` (`src/learning/calibration.ts`). The full hub checkout now includes `agents/outer-judge.agent.md` for that hash.
- **`npm run harness`** (`src/learning/harnessCli.ts`): `status`, `golden status|rebuild|compare|baseline|check|review|revoke|add`, `calibration status|scaffold|run`. It is the same code as the gate, needs no PowerShell, and makes no AI call.

**Designer commands, as in the Logic Apps designer.**

- **Redo** next to Undo (Ctrl/⌘+Z, Ctrl+Y, Ctrl+Shift+Z). A new edit clears the redo stack.
- **Discard** goes back to the saved `workflow.json` after a confirmation. It can be undone.
- **Workflow | Code view switch** shows the workflow definition as JSON; *Edit* opens the file.
- **More commands menu** with *Parameters*, *Connections* and *Errors* panels (where each is used, validation findings), *Create unit test cases* and *Show workflow code*.
- **Fix all.** One button (with the count of what is open) opens a panel with an input for every `<TODO:…>` placeholder and every unanswered question. Fill in what you know and press **Fix all**: a placeholder used in several steps is answered once and replaced everywhere, answers are saved to the questions, blank ones stay open, and one Undo reverts it all.
- **Unit test case matrix.** *Create unit test cases* writes `docs/test/<workflow>.unit-test-cases.md` (one case per branch, per the unit-testing skill). It never overwrites an existing file.
- **Go to operation.** A search button in the canvas controls (as the designer's *Search workflow actions*) opens a search box over every trigger and action. Typing narrows the list, Enter opens the first match, and choosing a step opens its panel and centres it on the canvas, opening any collapsed scope around it. Escape closes it.
- **Sticky notes.** A note button in the canvas controls adds a resizable, draggable, colourable note with Markdown. Notes live in `definition.metadata.notes` (the designer's format), are undoable, and are stripped before anything is sent to a model.
- **Multi-select.** Ctrl/⌘ or Shift + click picks several steps; a bar copies or deletes them together (one undo step). Steps inside a selected scope are copied with it.
- **Paste copied action.** The "+" menu on a connector pastes actions copied from the panel, the selection bar or another workflow.

**Accurate triggers and actions, fewer tokens, less difference between models.** See `docs/accuracy-and-token-plan.md`.

- **More steps are built by the tool, not written by the model.** 66 of the 75 existing catalog triggers, actions and connector operations (was 39) are built from parameters, so their type, operation id and connection are right by construction. For these entries the catalog values now win over a definition the model also wrote. 55 new connector operations (Event Hubs, Azure Queue, Azure Tables, FTP, DB2, IBM Host File and more MQ, Cosmos DB, Blob, SFTP and Service Bus operations) come from the designer's operation list as `documentedUnverified`; their parameters are not recorded yet, so the model still writes their definition and the per-step check below applies.
- **Each recommendation is checked and fixed once.** Expressions that cannot parse, and references to actions or variables the workflow does not have, are shown as warnings. One small request (only that step, its findings and the allowed names) asks for a correction, and it is used only if the step keeps its type and operation and has fewer findings (`logicAppBuilder.build.repairFindings`).
- **Slim prompt for plain steps** (`logicAppBuilder.tokens.slimPrompt`, on). A step with catalog candidates from the analysis is sent without the catalog id list and without the placement, logger and shared-component rules unless it needs them (about 28,000 instead of 39,400 characters, 24,600 with per-step rules). If the answer leaves the candidates, says none fits or is empty, the request is sent again with the full prompt.
- **One recommendation by default.** Alternatives come with Refine.
- **GitHub Copilot, Gemini and other engines without a provider cache** choose the skill rules per step, and plain steps with verified LLD facts are built without an AI call (`build.ruleSteps` now on).
- **Model classes.** Models are classed strong, standard or lean. Lean models always get the full prompt and more corrections. Copilot's default is the most capable model listed, not the first. *Test connection* runs a short format check and shows the model class. New experimental `ai.copilotStructuredOutput`.
- **Faster.** The product and LLM judges run in parallel; staged analysis outlines up to three workflows at a time; plan-first now also covers steps that simply follow the previous one.
- **Rules are no longer cut by position.** When a skill's rules exceed their cap, `must` and `mustNot` rules stay and lower-level ones are dropped whole; the dropped ids are logged. With an outline, skills the steps use outrank skills that only a keyword suggests.
- **Two switches that take values out of the model's hands** (both off by default):
  - `build.factReferences`: the AI writes `{{F12}}` where a value is an LLD fact, and the tool puts in the value read from the documents. The AI chooses which fact; it never retypes the text. An id the fact sheet does not have becomes a `<TODO:…>`.
  - `build.strictValues`: a value no source has, an unverified fact, and an expression that still refers to a missing action or variable after the automatic correction become `<TODO:…>` instead of a warning. Full auto build does not stop for them: a step from a batch plan is asked for again on its own, and the TODO stays in the workflow, counted in the run summary and listed in the report for Gate B.
- **The tool chooses the catalog entry when the evidence is clear** (`build.chooseEntryByRule`, on). When the analysis names several entries for a step, the tool chooses one if only one has the parameters the LLD facts give, or if the step's words match only one entry's title, tags or decision-table row (for example *topic* or *batch*). The AI then sees only that entry. When the evidence is unclear or the two signs disagree, the AI chooses as before. Refine, and the fall-back to the full prompt, show every candidate.
- **More steps are built without an AI call.** Rule-built steps now also cover steps with several candidates (when the tool can choose one), steps that only follow the step before them, and the trigger. A trigger whose settings need a judgment (concurrency of a queue or schedule trigger) still goes to the AI.
- **Settings → Build controls.** One page with a switch for each of these: build plain steps without an AI call, let the tool choose the entry, values by fact reference, strict values, slim prompt and the one-time correction. Each switch is also a VS Code setting.
- **Valid but unregistered action types** (for example Switch) are a warning, not an error. An invented type is still an error.
- **Reads in the wrong order are caught** (rule `REF-ORDER`, a warning, no AI call). An expression that reads an action that runs later or on a parallel branch (so its result may not be there yet) is flagged on the recommendation, before you accept it, and on the canvas, in the report and in the judges' input. In full auto, a planned step that would read out of order is asked for again on its own. Checked on the 68 real workflows in the repository: no false alarms over 168 references, and all 20 deliberately swapped cases caught.
- **Values that contradict the LLD are caught** (rule `FACT-CONFLICT`, a warning, no AI call). When a verified LLD fact names the step and parameter it fills (for example the queue name of the trigger) and the step holds a different literal there, the recommendation, the canvas, the report and the judges say so. Expressions, app settings, TODOs and prose values are never compared; a step that does not set the parameter at all is information (`FACT-MISSING`).
- **Full auto corrects a step once** (`build.autoFix`, on). When the primary recommendation reads out of order or contradicts an LLD fact, one more request is sent with only those findings, on the same slim prompt and for one recommendation. The answer is taken only if it is for the same outline item and has fewer findings; otherwise the first answer is kept with its warnings. Neither the grade nor the learning loop counts it as a refinement.
- **Full auto can stop for review** (`build.autoReview`, off). The run stops before accepting a step that is not on a `verifiedInRepo` or `coreWdl` entry, or still has one of those findings. The step waits on the canvas; after you accept, refine or skip it, *Build the remaining automatically* continues the same workflow instead of starting it again. Both switches are under Settings → Build controls → Full auto build.
- **Full auto shows what to check first.** Each workflow in the run summary now shows how many steps are not built on a `verifiedInRepo` or `coreWdl` catalog entry (the report's UNVERIFIED list) and how many outline items were skipped because no catalog entry fits.
- **Guarded by tests.** Every golden case under `evals/golden` is measured: catalog mapping and assemblability can only go up, and no case may have unknown types, dangling references or out-of-order reads. Each prompt tier and its static sections have a size cap (`test/evalHarness.test.ts`).

**A workflow designer that looks and works like the Azure Logic Apps designer.**

- **Cards in the Logic Apps style.** Every step is a card with its operation's brand colour: a coloured edge stripe, an icon tile and the operation type. Scope, Condition, Switch, For each and Until have a coloured header card above a framed area that holds their steps. Condition and Switch branches start with a *True*, *False* or case card.
- **Connectors you can read.** Arrows join the steps and are highlighted when a connected step is selected. A step that runs only after a failure, a skip or a timeout is joined by a dashed line with run-after lights; the lights' label names the step and the statuses. Parallel branches split and join with rounded fork and join lines.
- **Pan, zoom and minimap.** Drag the canvas or use the wheel to move around, and Ctrl/⌘ + wheel to zoom at the pointer. The controls at the bottom left zoom in, zoom out, go back to 100 %, fit the whole workflow and show or hide a minimap. With the canvas focused, the arrow keys move it, + and − zoom and 0 goes back to 100 %. Opening a finding centres its step, and a new or suggested step is moved into view.
- **Collapse scopes.** Each scope header can be collapsed into a summary card that shows how many steps it holds. One control collapses or expands every scope. A collapsed scope opens again by itself when a finding or a suggestion points inside it.
- **A step panel like the designer's.** Clicking a card, a Switch case or a check opens the step's panel in place of the right column. The panel has the icon, an editable title, a description, *More commands* (Copy action, Delete) and four tabs. **Parameters** shows the operation's own fields in the designer's order, with required marks, expression tokens, *Advanced parameters*, a query builder for conditions, key-value and schema editors, and *Use sample payload*. **Settings** shows the sections General, Data handling, Networking, Run after (statuses as checkboxes; the canvas line turns dashed at once), Security and Tracking. **Code view** shows the JSON with line numbers and can edit it. **About** shows the connector, the operation note, *Learn more*, tags and build details. A field is saved when you leave it, and Escape closes the panel.
- **The designer's real icons.** Triggers, actions, conditions, loops and scopes show the operation icons the Azure Logic Apps designer uses, taken from LogicAppsUX (MIT, © Microsoft). Service Bus, Blob, SFTP, SQL, Cosmos DB and MQ steps show their connector icons, and any other connector gets the designer's default connector icon. Expression, parameter and loop-item tokens use the designer's token icons too.
- **Card badges.** Cards show the designer's footer badges: a **lock** when secure inputs or outputs are on, a **comment** with the description, a **link** with the connection name (grey: *Connection required*), and a **beaker** when testing (static results) is configured. Scope headers show the description badge.
- **A "+" on every connector.** Each connector has a round "+" in the middle. It opens *Add an action* (insert here) and *Add a parallel branch* (beside the step the connector leads to). The choice aims the next recommended step, or a step pasted from JSON, at that connector, and the "+" stays lit until the step is added. A step placed first in a scope or branch takes the first position and the old start steps run after it.
- **Closer to the designer's look.** Flat cards with a larger icon tile and the brand colour on the tile, badges under the card's right corner, a Scope header with one title line and a chevron, and a blue frame around a selected scope. The "+" menu pops in with a short animation; reduced motion turns it off.
- **Grey connectors, blue when selected.** As in the Logic Apps designer, connectors are grey (`#b1b1b7` / `#adadad`) and turn blue (`#1f85ff`) when a connected step or the "+" is selected. The "+" is a round white button with the designer's shadow, scope frames use the designer's `#faf9f8` fill and `#979593` border, and the "+" tooltip names the steps: *Insert a new step between A and B* or *…after A*.
- **A "+" after the last step of every scope and branch.** An empty scope or branch has one too. Choosing a "+" moves the pending recommended step to that spot at once.
- **Drag and drop a step.** Press a card (or a scope header) and drag it: a picture of the card itself follows the pointer while the original stays as a faint placeholder, and every connector where it may land becomes a dashed blue drop zone with a "+" that lights up under the pointer. Where it may not land (its own place, inside itself) a grey "blocked" marker shows. Dropping on a connector moves the step there: first in a scope or branch, right after a step, or in parallel with one. A scope moves with all its steps. The steps that followed it close the gap, a step cannot be dropped into itself, and Escape cancels the drag. The move is one undo step. The trigger stays where it is.
- **Highlighted fork and join lines.** Selecting a step inside parallel lanes now lights its incoming fork line and its outgoing join line, and the connector after a parallel block, as it does for a single-lane step.
- **Collapse and expand variables.** In Initialize variable each variable is a heading row: a chevron, its name ("New variable" until it has one), a type badge and a delete button, as in the designer. Its Name, Type and Value show when it is open. A lone variable and a newly added one open; the rest start folded. The last variable cannot be deleted.
- **Zoom out further.** The minimum zoom is 5 % (was 25 %), as in the designer, so "fit" shows a long workflow whole.
- **Collapsible and stretchable sections.** Every section of the side column (the outline cards, the judges, and the Tokens and Skills views: latest call, forecast, session tiles, call lists) folds by its heading, and its state is kept while you work. Two buttons above the column collapse or expand all of them. The divider between the canvas and the column can be dragged (or moved with the arrow keys) to give either more room; double-click puts it back. The live recommendation is never folded, so a pending decision cannot be hidden.
- **Token numbers that do not overstate.** The cost reads "—" instead of "$0" when no call had a known price, and "≥ $x" when only some did. The provider-cache tile reads "—" for an engine that does not report its cache, instead of a made-up 0 %. The forecast no longer assumes a 1,200-token answer for a call whose output size is unknown: such a call gives no dollar forecast.

- **Coloured JSON view for the Body field.** A Body or other JSON field is shown and edited as syntax-coloured JSON.
- Fix: *No usable recommendation came back* no longer appears when the model proposes a catalog pattern such as the Common Logger, and the Common Logger's own values are no longer flagged as CAT-SAMPLE copies.
- Works in right-to-left languages and in every theme. No new dependencies: the layout and the build steps are unchanged.
- Fix: *Paste corrected workflow* scrolls to the workflow editor reliably. If the smooth scroll is cut short, the view jumps to the editor.
- Fix: plain *ghost* buttons no longer pulse and no longer get the dashed border meant for suggested steps.

**Builds grounded in the LLD and the catalog, and kept up to date when the documents change.**

- **The documents can change.** The outline keeps a fingerprint of every document section it was made from. When the LLD or a supporting document changes, the builder lists the sections that changed, were added or were removed, and the workflows and outline items they affect. Nothing is rebuilt or removed automatically. Accepted work is kept, and affected items are marked *changed in the LLD* until you mark them **Reviewed**. You then choose one of three actions. **Update the changed parts** sends only the changed sections and the current outline to the AI. **Analyze again** is suggested when most sections changed; accepted and saved work carries over to matching workflows and steps. **Keep the outline** leaves everything as it is.
- **Values read from the LLD.** The analysis lists the concrete values a build needs (queue, topic and setting names, schedules, retry counts, endpoints), each with the section and quote it comes from. A value counts as *checked* only when the quote is found in the documents; unchecked values are shown as assumptions. Each analysis makes a new version of the list, so a changed value is visible.
- **Coverage and gaps.** After the analysis, the outline lists the LLD requirement sections that no workflow, trigger, step or value refers to. An outline step that no catalog building block fits becomes a question in the outline. Answer it and re-analyze, skip the step, or tell the AI how to build it.
- **Catalog assembly** (`logicAppBuilder.build.catalogAssembly`, on). For catalog entries that can be built from parameters, the AI gives only the values and the builder writes the definition from the catalog entry. The type, operation identity and setting shapes therefore never come from the model. Sample values from reference projects are never copied, and a required value the LLD does not give becomes `<TODO:…>`. Each suggestion is labelled *Assembled from the catalog*, *Built without AI* or *Written by the AI*.
- **Catalog checks.** Every step and saved workflow is checked against the catalog entry it comes from: operation identity, allowed values, required parameters, and values copied from a reference sample. These findings are warnings. An expression that names an action or variable the workflow does not have is an error, because Logic Apps rejects it on save. An entity name or endpoint (queue, topic, table, path, URL…) that appears in no document, answer, LLD value, catalog entry or the workflow itself is flagged as a possible guess.
- **Project conventions.** New steps reuse the names the project already uses: the connection names in `connections.json`, the app setting names and the action naming. The builder doesn't invent a second name for the same thing. Setting values are never read.
- **Add settings & connections**, offered after saving, adds what the workflow needs to the project's existing `connections.json`, `host.json` and settings files. It only adds: an existing value is never changed, and a different value is listed as a conflict. Each file is first copied to `<project>.versions/_config/<time>/`, beside the project, so the copy is not deployed.
- **Skills updated.** When the skills change, workflows saved in this workspace with an older skills version are checked again with the new skills. Nothing in them is changed. Open one to correct it, or **Acknowledge** the re-check.
- **Search in other words.** Finding LLD sections and catalog entries also counts word forms (*orders / ordering*), parts of identifiers (*SalesOrderQueue*), joined words (*service bus / servicebus*), integration synonyms (*mail / email / smtp*) and close spellings. These always count less than an exact match. A synonym or close spelling alone never brings a section or entry into a prompt.

**Fewer tokens, and answers that always parse.**

- **Structured output** (`logicAppBuilder.ai.structuredOutput`, on). Claude and Gemini get the exact JSON schema for recommendations and judge verdicts, so the answer always parses and has every required field. A model that rejects the schema is asked once more without it, and the builder remembers this for that model. Copilot, watsonx and Bob keep the prompt's JSON contract. A broken answer is first repaired locally, then by a small call that sends only the broken answer; only after that is the whole request sent again. A cut-off answer is never patched into a whole one.
- `logicAppBuilder.ai.routineModel`: an optional cheaper model per engine for the judges and the JSON repair call. The analysis and the recommendations keep the model chosen in the builder, and if the routine model fails, the main model answers. Read from user settings only.
- `logicAppBuilder.ai.effort` (Claude): reasoning effort per kind of call. With `auto`, the analysis, recommendations, skill proposals and pictures stay at high, the judges use medium and JSON repair uses low.
- `logicAppBuilder.tokens.summarizeWorkflow` (on): once the workflow is larger than 16,000 characters, large properties of the actions the step does not touch (a Parse JSON schema, a long body) are shortened in the prompt. The structure, every action, runAfter and expressions stay. The AI is told not to update a shortened action, and an update of one is flagged.
- `logicAppBuilder.build.planFirst` (`auto`): a full auto build recommends the next plain outline items in one request. Each item is still checked against the workflow when its turn comes. If one does not fit, it and every item after it are recommended step by step. Step-by-step building is not affected.
- `logicAppBuilder.build.ruleSteps` (off, opt-in): a plain step with one catalog candidate, whose required values are all checked LLD values, is built with no AI call. Any check finding, TODO or doubt sends the step to the AI as usual.
- `logicAppBuilder.analysis.staged` (on): documents too large for one analysis request are analyzed in parts instead of being cut off. The first request finds which workflows there are, then each workflow gets its own request.
- The product judge reads at most 40,000 characters of the LLD (the sections the outline refers to) instead of filling the model's context window. Judge calls use the local response cache, so judging an unchanged workflow again sends no request. With Claude, the `auto` mode of `logicAppBuilder.tokens.lldContext` sends whole documents only when caching them costs less over the workflow's steps than sending sections. The trigger step sends the outline's trigger candidates and up to 3 close alternatives (at most 5), not every trigger in the catalog.
- The interface is fully translated in all 10 languages, including about 110 older strings that were still shown in English.

**IBM Bob as an AI engine, connected safely.**

- **IBM Bob** is a fifth engine in **Settings ▸ AI engine**, next to Copilot, Claude, watsonx and Gemini. IBM documents no HTTP API for Bob, so the builder calls the Bob Shell CLI (`bob run --format json`), the documented programmatic route. You need Bob Shell installed and a Bob API key. A key with Scope = Inference is recommended; a key with Scope = General also needs your Team ID.
- Bob is a coding agent, and `bob run` approves every tool by default, so each call is locked down. Every tool group (read, edit, execute, browser, mcp, skill, todo, subagent, mode), MCP servers and subagents are off; it runs in ask mode with a turn limit and a Bobcoin cap (`logicAppBuilder.bob.maxCostPerCall`, default 5). Bob works in a new, empty, private temporary folder, which is deleted afterwards and never marked trusted. The IBM license is never accepted on your behalf.
- The key is kept in VS Code secret storage and is passed to Bob only as `BOB_API_KEY` in an allow-listed environment. It never appears on the command line, and VS Code's other variables (tokens, `NODE_OPTIONS`) do not reach Bob. The prompt goes in on stdin and passes the egress privacy guard first. No shell is used: an npm `bob.cmd` runs through `cmd.exe` with fixed, checked arguments only. Cancel or timeout kills the whole process tree. Error messages never show the key, the temporary folder or your home folder.
- `logicAppBuilder.bob.path` (machine scope) and `logicAppBuilder.bob.maxCostPerCall` (application scope) are read from user settings only, so a repository's `.vscode/settings.json` cannot point the builder at another program or raise the cap. A relative `PATH` entry is never used to find `bob`.
- Bob reads text only here; for pictures or PDFs, the builder points to Claude, Gemini or Copilot. Bob picks the model itself, so the model list shows "Auto-routed by IBM Bob". **Test connection** sends one short prompt and spends at most 1 Bobcoin.

**Every workflow of the project on the canvas; learn from the actual workflow.**

- The workflow name above the canvas is now a list of the project's workflows, plus any started in this session. Opening one keeps the workflow on the canvas, with its unsaved changes and judge verdicts, and brings back its own when you return. A workflow saved in the project opens with its steps matched to the catalog. Its `JUDGE-<workflow>.json` verdicts are loaded when they are newer than the workflow. You can then judge, validate, correct and save it as a new version. Full auto runs offer **Open on canvas** for each saved workflow. Building the next outline workflow after opening one no longer takes the opened workflow's name.
- **Learn from it** in the workflow.json editor: paste the actual, working workflow, and the learning agent turns its corrections into a skill change. Only replaced or missing catalog steps and connector operations count, and the change runs the full eval gate. One engineer is enough, because the change only reaches a review branch. It is pushed with your Git login, never merged automatically, to `learning/<version>-from-workflow-<id>`, and **Open pull request** opens GitHub's compare page. A folder hub keeps it as a proposal for the owners. The Git-login hub (download-only until now) can push such review branches. It writes through git plumbing in its own cache, never pushes to the published branch, runs without prompts and keeps your Git hooks.
- Judge verdicts are written to `JUDGE-<workflow>.json` only when they still match the canvas, and they replace that workflow's earlier verdicts.

**One live version per workflow.**

- Saving a workflow that exists no longer creates a copy beside it (`wf-x-v2`, `wf-x-v2-v2` …). Every workflow folder in a Logic App project is deployed and runs, so copies ran side by side. Now your build becomes the workflow's new version under its own name, and the previous version moves to `<project>.versions/<workflow>/v<N>` with its generation report and judge verdicts. That folder sits beside the project, so it is not deployed. Nothing is deleted, and a failed save moves everything back. Step by step asks first (**Save new version** or **Save under another name**); full auto does it itself. The generation report states the version.
- The Save button reads **Saved** while the canvas is what was saved (saving it again wrote another copy before), and **Save as new version** when the workflow exists. A finished full auto run that saved nothing no longer hides the Saved banner.
- Judge findings stay on one line and are truncated instead of widening the pane; the summary starts at the step name rather than its JSON path. The judges header wraps in narrow panes.
- Settings ▸ Learning says how published skill changes reach everyone and shows how many skill folders and catalog entries the synced skills hold.

**Skill grades and guideline priorities.**

- Every governed skill gets an A–F grade (skills tracker ▸ **Grades**, and on each skill chip / row). It combines the skill's own quality — approved or proposed, eval coverage (activation, product, NFR, rubric, fixtures), rules and decision tables, verification tier of its catalog entries — with how it worked in your builds: steps that applied its rules or entries accepted, edited, refined, skipped or removed later, and judge findings citing its rules. Build evidence counts more as it grows (up to 70 %) and is smoothed, so one bad step never fails a skill. Kept on this machine across sessions; *Reset* forgets the build evidence. Each grade lists why its quality is not 100.
- Project guideline pages and documents have a **priority**: *Must follow* (always in the cached prompt prefix, with up to one extra guideline budget of room; binding), *High*, *Normal* (default) or *Low* (background, only when clearly relevant). Selection weighs sections by priority, the prompt tags each section (`[MUST FOLLOW]`, `[HIGH]`, `[LOW]`) and tells the model the higher priority wins when pages disagree — the governed skills still win over every page. Set it when adding a page or on each page in **Settings ▸ Project guidelines** (`priority` in `logicAppBuilder.guidelines.sources`).
- The skills chip reads "AI saw 8/59 skills · 3/417 entries" to make clear it counts what went to the AI in this session.

**Live, per-session numbers.**

- The skills chip shows what the AI has seen in this build session, out of the whole library — `Skills 3.0.0 · 8/59 skills · 14/417 entries` — instead of the library size only. "Seen" means sent in a prompt, the `@logicapp` chat or a Copilot agent tool; reads for local checks are counted separately (tooltip and tracker). The skills tracker opens with the same numbers, bars and the list of skills seen.
- **New** starts the token tracker and the skills tracker at zero. Before, token totals kept growing across build sessions.
- Token history: each finished session (workflow, workspace / project, engines, requests, tokens, cache savings, cost, skills seen, steps) is kept in a new **Sessions** tab of the token tracker, with the total of all sessions; the token chip's tooltip shows it too. Kept in VS Code global state on this machine (up to 200 sessions); *Clear history* empties it. *Clear* in the tracker archives the numbers before resetting them, so the all-sessions total stays complete.

**Nothing sensitive leaves the machine.**

- Credentials and client-confidential values are now protected as well as personal data, everywhere text leaves VS Code. Before, documents were only PII-redacted: connection strings, passwords, keys, tokens, SAS signatures, private keys, hosts, IPs and tenant ids in an LLD reached the AI. Three placeholder families: `[PII:…]` (LBO-12), `[SECRET:…]` and `[CONFIDENTIAL:…]`.
- Feedback (*Refine*), answers to open questions, the decision log, `@logicapp` chat questions, the workflow JSON (also for the judges and the `#logicappDraft` agent tool) are protected before every request; before, they were sent as typed.
- Egress guard: every prompt to every engine (Copilot, Claude, Gemini, watsonx), the chat and the agent tools is checked once more right before it is sent. It is tuned to leave the governed skills untouched.
- Workflow values the model must repeat come back as `[HIDDEN:…]` and are restored locally — only into the action they came from, so a model (or a prompt-injected document) cannot move a secret into another action.
- New detection: labels in JSON, XML, YAML, `.config`, `.env`, CLI flags, inline "Label: value", Markdown / CSV tables (mapping specs keep field names, only sample values are hidden), env matrices and docx key/value rows; names after "contact / approved by / …", honorifics, `@mentions`, "Last, First"; checksummed ids (Luhn, IBAN, Verhoeff, NHS, CPF); unlabelled long numbers and random codes.
- `logicAppBuilder.privacy.sensitiveTerms`: client / project names hidden everywhere (also inside identifiers like `wf-GlobexToSap`) and put back locally in workflow names. **Hide** under a document preview adds a word and protects every document at once.
- `logicAppBuilder.privacy.protectMyIdentity` (on): your OS user name, git name / e-mail and machine name are protected.
- The shared learning hub sanitiser keeps key context: an edit `{path: "…password", value: "…"}` or a settings row `{name, value}` no longer passes a secret through as a plain string.

**Security hardening (2026-11 audit).**

- Skills hub sync (GitHub): archive entries with backslash, drive, stream, device or `..` paths stop the sync instead of being written. On Windows, `skills/x/..\..\file` could previously land outside the skills cache.
- Saving a workflow no longer follows a symbolic link or junction out of the workspace, and the generation report and judge verdict file are never written through a link left in their place.
- *Forget credential* (project guidelines) now deletes the stored token when the host was entered as a link.
- Project guideline pages are size-capped while they download, so a page without a `Content-Length` is never fully buffered.
- Catalog entries proposed by the learning agent may only name skills, never paths.

**Fix the workflow by hand, from the judges.**

- Each judge finding is clickable. It opens in full, selects and highlights the step(s) it cites on the canvas, and shows an editor for that step in place. Steps are found from the outline id (product judge) or the JSON pointers and names in the evidence. A failed finding also offers *Fix with AI*, which asks for an update of that step.
- Any trigger or action can be edited as JSON (the judges card or the Inspector) and renamed. A rename also updates runAfter and expressions such as `body('…')`. Without `runAfter` the step keeps its wiring. Invalid JSON never changes the workflow, and Undo reverts every edit.
- The workflow.json tab edits or pastes the whole workflow (or just its `definition`): *Apply*, or *Apply & judge*. Accepted steps follow their actions; an action that disappeared while one of the same type and operation appeared counts as renamed.
- *Add from JSON* on every insertion slot (and on the empty trigger): paste one action with a name, several by name, or a copy from the designer's code view.
- The judges are no longer limited to a saved workflow. Their verdicts show *workflow changed — judge again* once the canvas differs from what they judged.

**Learning from corrections.**

- A hand correction of a recommended step is shared like an edit made before accepting it (anonymised). So are recommended steps the user removed and connector operations added by hand. A judged workflow is shared once per distinct version.
- Settings ▸ Learning: *Open the hub policy* for its owners. When no signal qualifies because too few different users reported it, the panel says so and how a single-owner hub can lower `minDistinctUsers`. All signals of the last run can be listed.

**Parallel flows.**

- Recommendations now carry a placement:
  - *append* (the default; it joins any open branches);
  - *after X*;
  - *parallel with X* (a new branch with X's runAfter, nothing re-wired);
  - *join A + B*.

  Before, an "after X" request moved X's successor behind the new step, so every flow came out sequential.
- The LLD analysis records `dependsOn` per outline step. The next step gets a placement hint, and the pattern P1 shape is offered when the LLD has branches. Settlement, Response and Terminate are never parallelised.
- The canvas draws parallel lanes with the join below. The recommendation card shows a placement badge, and the preview comes from a dry-run insert.
- New checks:
  - a variable set in two parallel branches is an error (CPX-03);
  - a Response or Terminate that can end the run while a branch is running is a warning.

**Project guidelines.**

- Add GitHub wiki / GitHub files, Confluence (Cloud and Data Center), Azure DevOps wiki pages, any https page or workspace documents in the new **Settings ▸ Project guidelines** tab. New settings: `logicAppBuilder.guidelines.*`. New commands: **Add Project Guideline Page**, **Refresh Project Guidelines** and **Project Guidelines**.
- Pages are PII-redacted, cached per workspace, and fetched over https only. Credentials are stored per host in secret storage, and nothing follows a redirect to another host.
- The agent reads them beside the skills, and the skills win on a conflict. They go into the analysis, every recommendation and `@logicapp` chat, in token-saving form: build sections in the cached prefix, step sections per step. Both trackers show them.

**Token saver:** smaller recommend prompts with the same grounding, and caching for every engine.

- **LLD-first skill routing.** Topic skills are chosen once per build from the LLD text and the analysis outline, instead of per step from the candidate entries. A step's own catalog skills are still added when routing missed them.
- **Step-relevant LLD sections.** An LLD over 24,000 characters is split at its headings. Each recommend call gets the sections the step implements, plus a section map and the analysis summary. A value in a section the model was not shown becomes `<TODO:see LLD …>`. The analysis still reads the whole documents. New setting: `logicAppBuilder.tokens.lldContext`.
- **Cacheable prompt.** The recommend prompt is now a byte-identical prefix (rules, routed skills, catalog index, task, output contract and the whole LLD when sent whole) followed by the per-step part. Claude caches the prefix with `cache_control`, 1-hour TTL by default (`logicAppBuilder.tokens.promptCache`). Gemini 2.5+ caches it implicitly. A JSON retry reuses the cached prefix.
- **Local response cache, for every engine including GitHub Copilot.** An identical prompt to the same model is answered from a hashed, workspace-local store, so no request is sent. New command **Clear AI Response Cache**; new setting `logicAppBuilder.tokens.responseCache`. The panel shows when an answer came from the cache.
- **Live token tracker with a forecast.** A header chip, a drawer, a side tab and a command (**Show Token Tracker**). It shows:
  - every AI call's tokens and cost;
  - a context-window meter for the latest request, like Copilot Chat's;
  - where the prompt's tokens go, per section and category, and how much came from the provider or local cache;
  - session totals;
  - a forecast for the next step, the remaining outline steps and the session, in tokens and dollars.

  Copilot tokens are counted with the model's tokenizer; Claude, Gemini and watsonx use the provider's usage report. Dollars use Anthropic list prices (2026-11) for Claude. New settings: `logicAppBuilder.tokens.prices` (any model, overrides the built-ins) and `logicAppBuilder.tokens.copilotRequestPrice`. Totals survive a window reload; **Clear** resets them. The panel is translated into all 10 UI languages.
- **Usage in the output channel.** Each call logs the stable and per-step prompt size and the LLD mode. Claude and Gemini calls also log cache reads and writes.
- **Mechanical cuts.**
  - Catalog shapes and the workflow JSON are sent as compact JSON.
  - `standards-project` is no longer repeated as a topic skill (recommend and chat).
  - MINOR open questions are counted, not listed.
  - Finished outline items drop their notes.
  - The decisions log shows the latest 12 entries.
- **Measured** on sample LLD INV-001 over a 10-step build, using the extension's own estimate of 3 characters per token:
  - The LLD with appendices (69,000 characters) needs about 47% fewer prompt tokens on Copilot, Gemini and watsonx.
  - On Claude it is billed about 67% less once the prefix is cached.
  - The small sample LLD is about 6% smaller: its prompt is mostly the governance rules, which are kept in full.

## 0.3.1

Revalidation release: end-to-end, UI, security and performance pass.

- **Navigation fix.** After a workflow is built you can go back to Documents or the LLD outline and return to it.
  - "Build step by step" and "Review & save" in the step bar now work.
  - A "Back to the workflow" banner appears on Documents and the LLD outline.
  - "Start building" and "Skip analysis" ask before replacing a workflow on the canvas.
- **Narrow panels.** The header adapts to narrow windows and no longer overflows at 1024, 800 or 640 px. Every icon button has an accessible name.
- **Security:**
  - Rollback records from the hub can no longer write outside the working copy (path validation).
  - Skill names from the model are validated as names.
  - Malformed or hostile observation, proposal, release and state files in the hub are dropped and can no longer break a learning run. Observation files over 2 MB are ignored.
  - Links from hub data are https only.
  - `openFile` only opens files inside the workspace.
  - **Workspace Trust:** in Restricted Mode, skills shipped inside the workspace are not used, the PowerShell validator does not run, and workspace values of `skillsPath`, `outputRoot` and `hub.*` are ignored.
  - The integration-test hook is only exposed in test mode.
- **Dependencies:** `@vscode/vsce` 4.1.1 with patched `minimatch`. `npm audit` reports 0 vulnerabilities, development dependencies included.
- **Performance:**
  - The learning agent's evals and tree copies yield to the event loop: the worst extension-host block went from about 0.5 s to about 0.2 s.
  - The Learning view no longer re-reads hub files on every state update.
  - The skills tracker's per-file lists are bounded.
- **Hub settings changes:** turning the hub off (or switching hubs) reloads the right skills immediately. A copy synced from another hub is never used.
- **New test suites:**
  - `npm run test:ui`: headless Chrome drives every screen and tab and checks for console errors, overflow and accessible names.
  - `npm run test:vscode`: an end-to-end suite inside a real, isolated VS Code.

## 0.3.0

- **Shared skills learning loop.** With a skills hub configured (`logicAppBuilder.hub.*`: a shared folder or a GitHub repository), every user gets the same managed skills, and the skills improve from how everyone uses them.
  - **Managed skills:** a read-only, hash-verified copy of what the hub publishes. A local edit is detected and the published copy restored (GOV-02, GOV-11). `skillsPath` and workspace copies are ignored while a hub is configured.
  - **Observations:** accepted, alternative, edited (with the exact fields changed), skipped, refined and removed steps; validator findings; judge results; catalog misses. Sanitised before they leave the machine (LRN-03, LBO-12) and shared with the hub. Can be turned off.
  - **Judges:** the product judge and LLM judge from `quality-judging` run after each save. Verdicts must carry evidence (JDG-01, JDG-02, JDG-04) and are advisory (JDG-08). Written to `JUDGE-<workflow>.json`.
  - **Learning agent:** counts signals repeated by several users. Owner-controlled thresholds in `learning/policy.json` mean one user can never force a change. It asks the AI engine for the smallest skill edit as constrained operations and checks them against the policy and governance:
    - never the protected skills;
    - never an anchor rule or a rule level;
    - never a tier upgrade;
    - no URLs or injected text.
  - **Eval gate:** each change must pass the gate before it is published as a new skills version (VERSION, CHANGELOG, AUDIT-LOG, proposal record, rollback record, index.json, skills-manifest.json). It runs TypeScript ports of the skills repo's own tools: lint and the SKILL.md render, security scan, `skill_evals` check, selftest and activation, golden cases, scope and replay. Only new findings count against a change.
  - **Publishing:** a folder hub publishes directly. A GitHub hub opens a pull request gated by the central CI, with auto-merge.
  - **Regression watch:** a learned change whose outcomes do not improve is rolled back the same way.
  - **Learning tab in Settings:** hub status, what is shared, the policy, the last run, every proposal with its eval results, and the learned versions.
- New commands:
  - Show Skills Learning
  - Sync Skills from Hub
  - Run Skills Learning Agent Now
  - Create Skills Hub in Folder…
  - Sign in to GitHub for the Skills Hub
  - Show Observations Shared with the Skills Hub
  - Judge the Workflow

## 0.2.0

- AI engines like the Liquid Template Debugger: GitHub Copilot, Anthropic Claude (official SDK, streaming, adaptive thinking, server-side refusal fallbacks), IBM watsonx and Google Gemini. Keys are kept in SecretStorage; each provider has its own model choice; **Test connection** and **Forget key** are available.
- Settings page: 10 themes (Auto follows VS Code), accent colours (presets and custom), 10 UI languages including Arabic right-to-left; the AI writes its human-readable text in the chosen language.
- Live skills tracker: which skills, files and entries every analysis, recommendation, check, save, chat and agent tool call reads. Available as a drawer, a tab and live chips while the AI works; the generation report gets a "Skills used" table.
- Commands: Open Settings, Select AI Engine, Show Skills Tracker.

## 0.1.0

- Step-by-step workflow builder: LLD → outline → one Copilot recommendation at a time (accept / alternative / edit / refine / skip) → create-only save with GENERATION-REPORT.
- Grounded on the governed integration skills (catalog shapes, rules, skeletons, verified registry); PII redaction before Copilot (LBO-12).
- `@logicapp` chat participant (/build, /next, /catalog, /skill) and Language Model tools for Copilot agent mode.

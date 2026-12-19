# Logic App Workflow Builder

Turn an LLD into an Azure Logic Apps Standard workflow, one step at a time. An AI engine suggests each trigger and action based on your team's integration skills. You accept, change or skip every step, and the workflow grows on a live canvas.

## Getting started

1. Open the builder: **Logic App Builder: Open Workflow Builder**, or right-click an LLD (`.md`, `.docx`, `.txt`) and choose **Build Logic App Workflow from this LLD**.
2. Add the LLD and any supporting documents (mapping sheets, samples).
3. Click **Analyze LLD**. You get an outline of the workflow and a list of open questions.
4. Click **Start building**. For each step, **Add to workflow**, pick an alternative, edit it, **Refine** it with a hint, or **Skip** it.
5. Click **Save workflow**. The workflow, a generation report and any missing project files are written to `src/<project>/`. Existing shared project files are not changed when you save. Afterwards, **Add settings & connections** can add the connections and settings the workflow needs to them. It never changes an existing value, and it backs each file up first. The project holds one live version of each workflow, because every workflow folder in it is deployed and runs. Saving a workflow that already exists makes your build its new version, and the previous one moves to `src/<project>.versions/<workflow>/v<N>` with its report and judge verdicts. That folder sits beside the project, so it is not deployed. Nothing is deleted.

## Features

**Step-by-step building**
- Each suggestion shows the catalog entry it is based on, the LLD section it implements, any TODOs, and the exact workflow JSON.
- Values missing from the LLD are left as `<TODO:…>`, never guessed.
- Built-in checks run as you build, and each saved workflow gets a report of TODOs, settings to create and decisions made.
- Keyboard: `Alt A` add · `Alt 1-3` alternatives · `Alt R` refine · `Alt S` skip.
- Each suggestion says how it was made: *Assembled from the catalog* (the AI gave only the values), *Built without AI* or *Written by the AI*.

**Grounded in the LLD and the catalog**
- The analysis lists the values the build needs, such as queue, topic and setting names, schedules and endpoints. Each value shows the LLD quote it comes from, and is marked *checked* when that quote is found in the documents.
- The outline shows which LLD requirement sections it does not cover. A step that no catalog building block fits becomes a question for you, so the AI doesn't make one up later.
- When a catalog entry can be built from parameters, the AI gives only the values, and the definition comes from the catalog entry (`logicAppBuilder.build.catalogAssembly`). A value the LLD doesn't give becomes `<TODO:…>`.
- Every step and saved workflow is checked against the catalog. A queue, path, URL or other name that appears in no document, answer or catalog entry is flagged as a possible guess.
- New steps reuse the connection and app setting names the project already has.

**When the documents change**
- If you change the LLD after the outline was made, the builder lists the sections that changed and the workflows and steps they affect. Accepted work is kept. Affected steps stay marked until you choose **Reviewed**.
- Choose **Update the changed parts** (a smaller request), **Analyze again** or **Keep the outline**.
- When the skills are updated, workflows saved with older skills are checked again. Nothing in them is changed.

**Every workflow of the project**
- When the project has more than one workflow, the name above the canvas becomes a list. Pick a workflow to open it on the canvas, then judge it, validate it, correct it by hand or by pasting JSON, and save it as a new version.
- The workflow you leave stays as it was, with unsaved changes and judge verdicts, and comes back when you pick it again. A workflow saved in the project opens with its last judge verdicts, if they are newer than the workflow.
- After a full auto run, **Open on canvas** next to each saved workflow does the same.

**Designer commands**
- **Undo / Redo** (`Ctrl/⌘ Z`, `Ctrl Y` or `Ctrl Shift Z`) and **Discard**, which returns to the saved `workflow.json` after a confirmation and can itself be undone.
- A **Workflow | Code** switch shows the workflow definition as JSON.
- The **More commands** menu has **Parameters**, **Connections** and **Errors** panels, **Create unit test cases** and **Show workflow code**.
- **Create unit test cases** writes `docs/test/<workflow>.unit-test-cases.md`, one case per branch, and never overwrites an existing file.
- A step that runs after a failure shows a short **On failure** tag on its card. Hover it for the full run-after list.
- The **Search** button in the canvas controls (*Go to operation*) finds a step by name and opens it on the canvas.
- **Sticky notes.** The note button in the canvas controls adds a note you can drag, resize, recolour and write in Markdown. Notes are saved in the workflow's `metadata.notes` (as the Logic Apps designer does) and are never sent to a model.
- **Select several steps.** Ctrl/⌘ or Shift + click picks steps; a bar then copies or deletes them all at once (Ctrl/⌘ + C, Delete, Escape to clear). Deleting is one undo step. The "+" menu has **Paste copied action** to put them back anywhere.

**Learn from the actual workflow**
- In the **workflow.json** tab, paste the workflow that actually works (for example, the one fixed and deployed by hand) and tick **Learn from it**.
- The learning agent compares it with the generated workflow and proposes changes to the skills. It learns only general facts: a catalog step or connector operation that was replaced, or one the catalog lacked. Values specific to one integration are left out.
- A change that passes every eval is pushed with your Git login to a new `learning/…` branch of the skills hub. It is never merged automatically: open the pull request from the notification or the card. Everyone gets it once it has been reviewed and merged. Pushing needs write access to the hub repository.
- With a folder hub, which has no branches, the change is kept as a proposal for the skill owners.

**How the skills learn safely**
- Before any learned change can reach anyone, every golden workflow (`evals/golden` in the hub) is built again through the catalog, once with the current skills and once with the change. The change is refused if fewer steps can be built from the catalog, if the rebuilt workflows reproduce less of the golden ones, or if invented values, TODOs or validator errors go up.
- Each proposal and release shows those numbers as a before/after table, including what got better.
- A learned change publishes itself only when enough golden cases have been signed off by a named person (`minReviewedGolden` in the hub's `learning/policy.json`, default 5). Until then a skill owner decides every change. A sign-off records a hash of what was reviewed, so a later edit to the case makes the review stale.
- Judge findings feed learning only after the judge has been calibrated against human labels (rule JDG-06): at least 90% agreement on criteria that should pass and on criteria that should fail.
- From the terminal: `npm run harness -- status` shows all of this for a skills repo. `golden review <id> --by "<name>"` signs a case off, `golden add` adds a case from a saved project, `golden compare --base <dir> --cand <dir>` compares two skills folders, and `calibration run` checks the judge. No AI call is made.

**Parallel branches**
- When the LLD says steps run at the same time, the builder suggests parallel branches and a step that joins them.
- The canvas shows branches side by side, and each suggestion is labelled, for example "In parallel with Post_Invoice" or "Joins A + B".
- Steps stay in sequence unless the LLD supports running them in parallel.

**Project guidelines**
- Add your team's pages under **Settings ▸ Project guidelines**: GitHub wiki pages or files, Confluence pages, Azure DevOps wiki pages, any https page, or a document in the workspace.
- The AI follows them alongside your skills. If a page conflicts with a skill, the skill wins.
- For private pages, add a token for that site. It is stored securely and sent only to that site.

**AI engines**
- GitHub Copilot (no key needed), Anthropic Claude, IBM watsonx, IBM Bob or Google Gemini.
- Choose the engine and model in **Settings ▸ AI engine**. API keys are kept in VS Code's secure storage.
- **IBM Bob** needs [IBM Bob Shell](https://bob.ibm.com/docs/shell) (`bob`) on your machine and a Bob API key from bob.ibm.com (Admin ▸ API keys). Run `bob` once in a terminal to accept its license. Prefer a key with **Scope = Inference**: it can only run inference and needs no team ID. A key with Scope = General also needs your **Team ID**.
  - Bob is a coding agent, so the builder runs it as a text engine only. Every tool group, MCP server and subagent is turned off. Bob works in an empty temporary folder that is deleted afterwards, so it cannot read or change your files or run commands.
  - The key goes only into the Bob process's environment, never on its command line. The prompt goes in on stdin. No other environment variable of VS Code reaches Bob.
  - Each request is capped at `logicAppBuilder.bob.maxCostPerCall` Bobcoins (default 5; 1 Bobcoin = 0.50 USD). **Test connection** sends one short prompt. `logicAppBuilder.bob.path` points to `bob` if it is not on `PATH`. Both settings are read from your user settings only, so a repository cannot change them.
  - Bob picks the model itself, and reads text only: for pictures or PDFs, use Claude, Gemini or Copilot.

**Fewer tokens**
- Only the parts of the LLD, skills and guidelines that matter for each step are sent.
- With Claude, the part of the prompt that repeats at every step is cached, so it costs less after the first step.
- A question that was already answered (re-running the analysis, restarting a workflow) is answered from a local cache, with no new request.
- Claude and Gemini answer to an exact JSON schema, so their answers always parse. With the other engines, a broken answer is repaired on your machine, or by a small call that sends only the broken answer, instead of the whole request again.
- In a large workflow, the big parts of actions the current step doesn't touch are shortened in the prompt.
- A full auto build recommends several plain steps in one request.
- Optional: a cheaper model for the judges (`logicAppBuilder.ai.routineModel`). You can also build plain steps with no AI call at all, when every value they need is checked in the LLD (`logicAppBuilder.build.ruleSteps`, off by default).

**Token tracker**
- The **Tokens** chip in the header shows the tokens and cost of every AI call, where the tokens go, and how full the model's context window is.
- A forecast shows the next step, the rest of the build and the session total, in tokens and dollars.
- Claude prices are built in. Add prices for other models in `logicAppBuilder.tokens.prices`.

**Skills tracker**
- The **Skills** chip shows, live, which skills and files the AI is using for each step.
- The saved report lists the skills that shaped the workflow.

**Copilot Chat**
- Ask `@logicapp` about triggers, actions and project rules.
- Commands: `/build` to open the builder, `/next` for the next step, `/catalog` to search the catalog, `/skill` to show a skill's rules.

**Shared skills (optional)**
- Connect a shared skills hub (a folder or a GitHub repository) under **Settings ▸ Learning**. Everyone then uses the same, read-only skills.
- The builder shares sanitised usage signals with the hub so the skill owners can improve the skills. No document text or personal data is shared, and you can turn this off.

**Look and language**
- Themes, including one that follows VS Code, plus an accent colour of your choice.
- The interface is available in 10 languages, and the AI writes its explanations in the language you choose.

## Privacy

Nothing sensitive leaves your machine — not to any AI engine (Copilot, Claude, Gemini, watsonx, Bob), not to the Copilot agent, not to the shared learning hub. Values are replaced on your machine with placeholders:

| Placeholder | What it hides |
|---|---|
| `[PII:…]` | Personal data: names (also `@mentions`, "Last, First", non-Latin scripts), e-mails, phones, national ids (SSN, NINO, Aadhaar, PAN, NHS, CPF, SIN, passport…), bank and card data, addresses, dates of birth, health and other special-category data, employee / customer ids, user names (skill rule LBO-12) |
| `[SECRET:…]` | Credentials: passwords, API keys and tokens (Azure, GitHub, AWS, Google, Stripe, OpenAI, Anthropic, Slack…), connection strings, SAS / `sig=` / `code=` signatures, JWTs, private keys, webhook URLs |
| `[CONFIDENTIAL:…]` | Client-confidential values: client and company names, your sensitive terms, hosts (the public service suffix stays, e.g. `[…].servicebus.windows.net`), IP / MAC addresses, tenant / subscription / client ids, resource names, unlabelled account numbers and codes |
| `[HIDDEN:…]` | Values in the workflow you are building; they are put back locally, and only into the action they came from |

- Documents and guideline pages are protected when they are added; your feedback, answers, chat questions and the workflow JSON before each request.
- An **egress guard** checks every prompt once more right before it is sent, whatever built it.
- Your own name, user name, git e-mail and machine name are protected too (`logicAppBuilder.privacy.protectMyIdentity`).
- See something in a document preview that must not leave? Type it under **Preview** and choose **Hide**: it is added to `logicAppBuilder.privacy.sensitiveTerms` and hidden in every document and prompt. Client names you list there come back as the real name in generated workflow names.
- Only counts are logged ("3 sensitive values replaced"), never a value.
- In Restricted Mode (an untrusted workspace), the builder ignores skills and guideline files that come with the workspace and does not run scripts.

## Skill grades and guideline priorities

- **Skill grades (A–F)** — skills tracker ▸ *Grades*: each skill's own quality (approved, evals, rules, verified catalog entries) combined with how it worked in your builds (steps accepted, edited, refined, skipped or removed, and judge findings). Click a skill for the reasons.
- **Guideline priority** — *Settings ▸ Project guidelines*: *Must follow* pages are always sent and binding, *High* pages are preferred, *Low* pages are background only. When pages disagree the higher priority wins; the governed skills always win.

## Main settings

| Setting | What it does |
|---|---|
| `logicAppBuilder.skillsPath` | Where your skills folder is (found automatically by default) |
| `logicAppBuilder.outputRoot` | Where workflows are saved (default `src`) |
| `logicAppBuilder.piiAllowList` | Values (or domains) that should not be masked, such as a shared mailbox |
| `logicAppBuilder.privacy.sensitiveTerms` | Client, project, system or people names that must never leave your machine |
| `logicAppBuilder.privacy.protectMyIdentity` | Also protect your own name, user name, e-mail and machine name (on by default) |
| `logicAppBuilder.guidelines.sources` | Your project guideline pages |
| `logicAppBuilder.tokens.responseCache` | Reuse earlier answers to identical requests (on by default) |
| `logicAppBuilder.tokens.prices` | Prices for the cost estimate, per model |
| `logicAppBuilder.build.catalogAssembly` | Build catalog steps from the catalog entry, with the AI giving only the values (on by default) |
| `logicAppBuilder.build.ruleSteps` | Build plain steps with no AI call when every value they need is checked in the LLD (off by default) |
| `logicAppBuilder.ai.routineModel` | A cheaper model per engine for the judges and JSON repair (read from your user settings only) |

All settings are listed under **Logic App Builder** in VS Code settings.

## Limits

- PDF files are not read. Save the LLD as `.docx` or `.md`.
- The builder creates new workflows. It does not update existing ones.
- Suggestions are recommendations. Review the TODO and unverified items in the report before deploying.

# Logic App Workflow Builder

**Turn an LLD into an Azure Logic Apps Standard workflow, one step at a time.**

The AI reads your LLD, plans the workflow and suggests each trigger and action from your team's integration skills. You accept, refine or skip every step, and the workflow grows on a canvas that looks like the Logic Apps designer.

## How it works

| 1 · Analyze | 2 · Build | 3 · Save |
|---|---|---|
| The AI reads your LLD and returns a workflow outline, the values it found and any open questions. | Each step is suggested from the skills catalog. Accept, refine, edit or skip it, or let **Full auto** build everything. | The workflow and a generation report are written to `src/<project>/`, ready to review and deploy. |

## Quick start

1. Click the **Logic App Builder** icon in the Activity Bar and choose **Open Workflow Builder**, or right-click an LLD and choose **Build Logic App Workflow from this LLD**.
2. Pick an AI engine under **Settings ▸ AI engine**. GitHub Copilot needs no key.
3. Add your LLD and any supporting documents, such as mapping sheets or samples.
4. Click **Analyze LLD**, review the outline, then click **Start building**.
5. Click **Save workflow**, then **Add settings & connections** to add what the workflow needs to the project's settings and connections files.

> Values the LLD doesn't give are left as `<TODO:…>`, never guessed. **Fix all** lets you fill them all in one place.

## Features

| Feature | What you get |
|---|---|
| **Step by step or Full auto** | Review each step yourself, or build and save every workflow in the LLD in one run. |
| **Grounded in your documents** | Steps are built from your skills catalog. Each value shows the LLD quote it came from, and possible guesses are flagged. |
| **Designer-style canvas** | Drag and drop, parallel branches, undo and redo, a code view, step search, sticky notes and multi-select. |
| **Quality checks** | Checks run as you build, AI judges review the saved workflow, and unit test cases are written for you. |
| **Reads your documents** | Word, PowerPoint, Excel, Markdown, text, PDF, draw.io and Visio diagrams, and pictures. |
| **Follows LLD changes** | When a document changes, you see which sections changed and which steps they affect. Accepted work is kept. |
| **Existing workflows** | Open any workflow in the project, judge it, fix it and save it as a new version. |
| **Token and skills trackers** | Live token use, cost and forecast, and which skills and files the AI used for each step. |
| **Project guidelines** | Add your team's pages from GitHub, Confluence, Azure DevOps or any https site. The AI follows them alongside your skills. |
| **Shared skills hub** | Connect a team hub (a GitHub repository or a folder) so everyone builds with the same skills. Improvements reach everyone only after review. |
| **Copilot Chat** | Ask `@logicapp` about triggers, actions and project rules. |
| **Languages and themes** | 10 interface languages, and themes that include one following VS Code. |

## AI engines

| Engine | What you need |
|---|---|
| GitHub Copilot | A Copilot subscription (no key needed) |
| Anthropic Claude | An Anthropic API key |
| Claude (signed in on this computer) | Claude Code, signed in with an API account or a cloud provider (it runs sandboxed and reads text only; no key is entered). A claude.ai plan sign-in can't be used by other products |
| Google Gemini | A Google AI Studio API key |
| IBM watsonx | An IBM Cloud API key and a watsonx project |
| IBM Bob | IBM Bob Shell and a Bob API key (it runs sandboxed and reads text only) |

API keys are kept in VS Code's secure storage. Use **Test connection** to check your setup.

## Privacy

- Personal data, credentials and client names are replaced with placeholders **on your machine** before any request is sent.
- Every prompt is checked once more just before it is sent.
- Pictures and PDFs can't be masked, so the builder asks you before it sends them to the AI.
- Add names that must never leave your machine under `logicAppBuilder.privacy.sensitiveTerms`.

## Shortcuts

| Keys | Action |
|---|---|
| `Alt A` | Add the suggested step |
| `Alt 1`–`3` | Pick an alternative |
| `Alt R` / `Alt S` | Refine / Skip the step |
| `Alt N` | Ask for the next step |
| `Ctrl/⌘ Z` / `Ctrl Y` | Undo / Redo |

In Copilot Chat: `@logicapp /build` opens the builder, `/next` asks for the next step, `/catalog` searches the catalog and `/skill` shows a skill's rules.

## Key settings

| Setting | Purpose |
|---|---|
| `logicAppBuilder.skillsPath` | Your skills folder (found automatically; the bundled skills are used otherwise) |
| `logicAppBuilder.outputRoot` | Where workflows are saved (default `src`) |
| `logicAppBuilder.documents.readImages` | Whether pictures and PDFs go to the AI: `ask`, `always` or `never` |
| `logicAppBuilder.privacy.sensitiveTerms` | Names that must never leave your machine |
| `logicAppBuilder.guidelines.sources` | Your project guideline pages |

You'll find every setting under **Logic App Builder** in VS Code Settings, or in the builder's **Settings** panel.

## Good to know

- Suggestions are recommendations. Check the TODOs and unverified items in the report before you deploy.
- Saving never deletes anything. The previous version of a workflow moves to `src/<project>.versions/`, which is not deployed.
- Legacy `.doc`, `.ppt` and `.xls` files aren't supported. Save them as `.docx`, `.pptx` or `.xlsx` first.

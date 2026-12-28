# ADF Pipeline Builder

**Turn an LLD into Azure Data Factory pipelines, one step at a time.**

The AI reads your LLD, plans the pipelines and suggests each trigger and activity from your team's Data Factory skills. You accept, refine or skip every step, and the pipeline grows on a page laid out like the Author page of Azure Data Factory Studio.

## How it works

| 1 · Analyze | 2 · Build | 3 · Save |
|---|---|---|
| The AI reads your LLD and returns a pipeline outline, the values it found and any open questions. | Each step is suggested from the skills catalog. Accept, refine, edit or skip it, or let **Full auto** build everything. | The pipeline JSON, its trigger and a generation report are written to `src/<project>/` (`pipeline/<name>.json`, `trigger/`), ready to review and deploy. |

## Quick start

1. Click the **ADF Pipeline Builder** icon in the Activity Bar and choose **Open Pipeline Builder**, or right-click an LLD and choose **Build ADF Pipeline from this LLD**.
2. Pick an AI engine under **Settings ▸ AI engine**. GitHub Copilot needs no key.
3. Add your LLD and any supporting documents, such as mapping sheets or samples.
4. Click **Analyze LLD**, review the outline, then click **Start building**.
5. Click **Save pipeline**, then **Add settings & connections** to add the global parameters the pipeline needs to the project's `globalParameters` file.

> Values the LLD doesn't give are left as `<TODO:…>`, never guessed. **Fix all** lets you fill them all in one place.

## Features

| Feature | What you get |
|---|---|
| **Step by step or Full auto** | Review each step yourself, or build and save every pipeline in the LLD in one run. |
| **Grounded in your documents** | Steps are built from your skills catalog. Each value shows the LLD quote it came from, and possible guesses are flagged. |
| **The ADF Studio page** | Factory Resources, pipeline tabs, the Activities pane, a left-to-right canvas with success, failure, completion and skip links, the configuration pane under it, the expression builder, validation output, code, search, notes, undo and redo. |
| **Quality checks** | Checks run as you build, AI judges review the saved pipeline, and unit test cases are written for you. |
| **Reads your documents** | Word, PowerPoint, Excel, Markdown, text, PDF, draw.io and Visio diagrams, and pictures. |
| **Follows LLD changes** | When a document changes, you see which sections changed and which steps they affect. Accepted work is kept. |
| **Existing pipelines** | Open any pipeline in the project, judge it, fix it and save it as a new version. |
| **Token and skills trackers** | Live token use, cost and forecast, and which skills and files the AI used for each step. |
| **Project guidelines** | Add your team's pages from GitHub, Confluence, Azure DevOps or any https site. The AI follows them alongside your skills. |
| **Shared skills hub** | Connect a team hub (a GitHub repository or a folder) so everyone builds with the same skills. Improvements reach everyone only after review. |
| **Copilot Chat** | Ask `@adf` about triggers, activities and project rules. |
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
- Add names that must never leave your machine under `adfBuilder.privacy.sensitiveTerms`.

## Shortcuts

| Keys | Action |
|---|---|
| `Alt A` | Add the suggested step |
| `Alt 1`–`3` | Pick an alternative |
| `Alt R` / `Alt S` | Refine / Skip the step |
| `Alt N` | Ask for the next step |
| `Ctrl/⌘ Z` / `Ctrl Y` | Undo / Redo |

In Copilot Chat: `@adf /build` opens the builder, `/next` asks for the next step, `/catalog` searches the catalog and `/skill` shows a skill's rules.

## Key settings

| Setting | Purpose |
|---|---|
| `adfBuilder.skillsPath` | Your skills folder (found automatically; the bundled skills are used otherwise) |
| `adfBuilder.outputRoot` | Where pipelines are saved (default `src`) |
| `adfBuilder.documents.readImages` | Whether pictures and PDFs go to the AI: `ask`, `always` or `never` |
| `adfBuilder.privacy.sensitiveTerms` | Names that must never leave your machine |
| `adfBuilder.guidelines.sources` | Your project guideline pages |

You'll find every setting under **ADF Pipeline Builder** in VS Code Settings, or in the builder's **Settings** panel.

## Good to know

- Suggestions are recommendations. Check the TODOs and unverified items in the report before you deploy.
- A project is written and checked in one order: linked service, dataset, trigger, pipeline. Linked services and datasets that the project already has are left as they are; new ones contain `<TODO:…>` where the design gives no value.
- Saving never deletes anything. The previous version of a pipeline moves to `src/<project>.versions/`, which is not deployed.
- Legacy `.doc`, `.ppt` and `.xls` files aren't supported. Save them as `.docx`, `.pptx` or `.xlsx` first.

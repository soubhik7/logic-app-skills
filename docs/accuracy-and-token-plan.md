# Accuracy, token and speed plan

Status: done, except the items under "Not done". "Before" values were measured on the repo at commit `5f6c65e` unless marked *estimate*;
"After" values were measured with the eval harness (P0-1).

## Measured baseline

| Metric | Value |
|---|---|
| Trigger/action/connector-operation entries built from parameters | 39 of 75 (52%) |
| Recommend prompt, tiny LLD, slot mode | 34.5K chars (~9.8K tokens): stable 30.9K, per-step 3.5K |
| Recommend prompt, `docs/sample-lld.md` (12 KB), relevant mode | 46.5K chars (~13.3K tokens) |
| Largest static sections | routed skill rules 10.1K, governance 6.1K, TASK 5.6K, catalog index 4.5K |
| Rules cut by the character cap | 1-2 `must`/`mustNot` rules in 4 of 13 sampled skills, unlogged |
| Connectors with catalog shapes | 6 |
| Golden cases | 2, `baseline-unreviewed` |

## Changes

| ID | Change | Area |
|---|---|---|
| P0-1 | Eval harness: per golden case, assembly and prompt metrics per engine tier | Measurement |
| P0-3 | CI guard on prompt-section sizes | Measurement |
| P0-4 | Profile `changed()` / `view()` / persist / skill load | Measurement |
| A-1 | Make non-assemblable catalog entries assemblable | Accuracy |
| A-2 | Ignore a model-written definition for assemblable entries | Accuracy |
| A-3 | Per-step semantic check and one bounded repair call | Accuracy |
| A-4 | Rank rules by level when over the cap, never cut mid-rule, report dropped IDs | Accuracy |
| A-5 | Route skills from the outline's candidate entries | Accuracy |
| A-6 | New catalog entries for connectors the LLDs use | Coverage |
| A-7 | Draft catalog entries from the LogicAppsUX manifests | Coverage |
| A-8 | Valid-but-unregistered types are warnings, not errors | Accuracy |
| T-1 | Slim prompt tier for plain steps | Tokens |
| T-2 | One recommendation by default | Tokens |
| T-3 | Copilot per-step rules; rule-built steps on by default | Tokens |
| M-1 | Model capability tiers | Model variance |
| M-2 | Conformance probe; fix `models[0]` default | Model variance |
| M-3 | Spike: forced structured output on Copilot | Model variance |
| S-1 | Judges in parallel | Speed |
| S-2 | Staged analysis pass 2 in parallel | Speed |
| S-3 | Plan-first with dependent steps | Speed |
| R-1..R-4 | Runtime items, only if P0-4 shows a problem | Runtime |
| R-5 | Split `controller.ts` as areas are touched | Maintainability |
| L-1 | Accepted workflows become golden cases | Process |

## Principles

- Nothing that guards against hallucination is dropped from a prompt: governance rules, codeView shapes, tiers, the `<TODO:...>` rule.
- A slimmer prompt always has a fall-back to the full one.
- Catalog entries that are not verified stay `documentedUnverified`.
- Every change is covered by a test; the harness gates prompt changes.

## Results

Measured with `vscode-extension/test/evalHarness.test.ts` (`EVAL_REPORT=1`) and the test suite (329 tests before, 357 after; typecheck clean).

### Accuracy

| Measure | Before | After | Change |
|---|---|---|---|
| Trigger/action/connector entries the tool can build from parameters (type and `operationId` right by construction) | 39 of 75 | 66 of the same 75. The 55 new entries (130 in all) are not assemblable yet: they have no recorded parameters | A-1 |
| Golden `I002659A` nodes mapped to a catalog entry / assemblable | 47 / 46 of 68 | 51 / 51 of 68 | A-1 |
| Golden `I003797` nodes mapped to a catalog entry / assemblable | 27 / 27 of 39 | 31 / 31 of 39 | A-1 |
| Model-written `definition` vs catalog values | model wins | catalog wins for assemblable entries | A-2 |
| Per-step check of expressions, action and variable references | whole workflow only | per recommendation, with at most one repair call each (2 per request, 3 for lean models) | A-3 |
| Rules over the size cap | cut by position (lost `must` rules) | whole items by level, dropped ids logged | A-4 |
| Skill routing with an outline | keyword hits could outrank used skills | keywords for skills the outline does not use count half | A-5 |
| Valid WDL type missing from the registry | error | warning | A-8 |
| New catalog entries | none for Event Hubs, Queues, Tables, FTP, DB2, Host File, more MQ / Cosmos / Blob / SFTP / Service Bus operations | 55 (47 operations, 8 triggers), identity from the designer operation list (`builtInOperationResponse.ts`; every id checked against it); `documentedUnverified` in the catalog and the registry; no parameters recorded (not invented), so the model writes their definition and the per-step check applies | A-6, A-7 |

### Tokens (plain step, the harness's tiny LLD, slot mode, characters; the earlier 34.5K figure used another LLD)

| Prompt | Before | After |
|---|---|---|
| Full prompt (also the fallback) | 38,700 | 39,400 (the id list names 55 more entries) |
| Slim prompt (plain step) | – | 28,000 (-29% against the full prompt) |
| Slim prompt + per-step rules (engines without a provider cache, now Copilot too) | – | 24,600 (-38%) |
| Alternatives per call | primary + 2 | 1; up to 2 alternatives on Refine or when confidence is not high (T-2) |
| Plain steps with all required facts | 1 AI call each, opt-in | built without an AI call by default (T-3) |

The slim prompt always falls back to the full prompt when the answer names an entry outside its candidates, says `noneFits` or is empty. The full prompt grew because the catalog id list now names the 55 new entries; the slim tier does not send that list.

The plan's target of about 14K characters per step was **not reached**: the governance rules (5.7K), the build skill rules (9.5K; left out with per-step rules), the task text (3.4K) and the step's own catalog entries (3.2K) are still sent, because dropping them would remove guards against invention. Further savings would have to come from caching (Claude) or from trimming those texts with the eval harness as the guard. The one-line container rule (empty `actions` for Scope / If / Foreach / Until / Switch) stays in every tier.

### Model variance

- `modelTier()` classifies models as strong, standard or lean (M-1). Lean models never get the slim prompt and get up to 3 repair calls.
- Copilot's default model is the most capable one listed, not the first (M-2).
- Test connection runs a 4-point format probe and reports the model class (M-2).
- Opt-in `ai.copilotStructuredOutput` asks Copilot for the answer as a forced tool call (M-3, spike; not verified against a live Copilot).

### Speed

- The two judges run in parallel (S-1); staged-analysis pass 2 runs up to 3 workflows at a time (S-2); plan-first also covers steps that only follow the previous one (S-3).

### Runtime (P0-4)

Measured on a 55 KB workflow (120 actions): `JSON.stringify` 0.10 ms, `validateWorkflow` 4.2 ms, `catalogIssues` 5.2 ms, `SkillsLibrary.load` 7.9 ms. These timings are of the unobfuscated code. The minified bundle is 1.07 MB; the 9.5 MB `out/extension.js` is the **obfuscated** release bundle (`npm run obfuscate`: control-flow flattening, string arrays), which takes about 98 ms to compile against 18 ms for the minified one, once per activation. None of these is a bottleneck, so R-1 to R-4 are **not** done: there is no measured problem to fix. If activation time ever matters, `controlFlowFlatteningThreshold` and `splitStrings` in `.obfuscatorrc.json` are the levers.

### Follow-up: order of reads, review focus (no prompt change, no AI call)

- **REF-ORDER** (`outOfOrderReferences` in `builder/assemble.ts`): an expression that reads an action not on its runAfter path (downstream, or on a parallel branch) is a warning on the recommendation (from the dry-run insert), on the canvas, in the report, in the judges' input and in the build record the learning loop reads. A plan-first item with this warning drops the plan (`PLAN_MISFIT`). Measured on the 68 `workflow.json` files in the repository: 0 findings over 168 action references; 20 of 20 mutations (a reader made to run before the action it reads) caught. The eval harness now requires 0 for every golden case.
- **Full auto review focus:** each run result carries `unverified` (accepted steps not on a `verifiedInRepo` / `coreWdl` entry, the same list as the report's UNVERIFIED section) and `skipped` (outline items with no catalog fit), shown in the run summary.
- **Tokens:** unchanged. Neither check adds prompt text or a call; REF-ORDER is not sent to the repair call, which may not change runAfter.
- **FACT-CONFLICT / FACT-MISSING** (`builder/factCheck.ts`): a verified fact with a step and a parameter is compared with that step's literal (single-token values only: names, numbers, URLs, enums). On the recommendation, in live validation and so in the report, the judges and the build record.
- **Full auto correction** (`build.autoFix`, on): one extra request per step only when REF-ORDER or FACT-CONFLICT is found; it keeps the slim tier and the tool-chosen entry and asks for one recommendation (no alternatives). Accepted only for the same outline item with fewer findings.
- **Full auto review stop** (`build.autoReview`, off): stops before a step not on a verified entry or still with such a finding; the next run continues the workflow on the canvas.
- **Extension accuracy measurement:** the procedure is in `integration-skills/evals/README.md` (full auto on a golden input, `Compare-WorkflowStructure.ps1`, `Test-LiteralProvenance.ps1`). No number is recorded: it needs a model run and reviewed golden cases.

### Follow-up: step templates and prepared steps (2026-12-25)

- **Step templates** (`build.stepTemplates`, on): the analysis reads the whole LLD once and writes a template per trigger and step (why, inputs and where they come from, outputs, error handling, LLD sections). A recommendation gets the template and the sections it cites instead of the LLD; a refine searches every section, as before. Off for small models.
- **One definition** (`shared/schema.ts`, `shared/stepTemplate.ts`, `ai/analysisSchema.ts`) gives the TypeScript type, the answer format sent to the AI and the check of the answer.
- **Checks in code** (`ai/templateCheck.ts`): format, catalog ids, links between steps, cited sections. Mistakes go back to the AI once in one request; what the LLD does not say becomes an open question. The engineer approves the templates once per workflow.
- **Prepared steps** (`build.prepareAhead`, on): step by step, one request prepares up to 8 connected steps, decided one at a time. An edit or a skip asks again only for the steps that depend on it. Off for small models, for a place picked on the canvas, and with `build.planFirst` = `off`.
- **End of the outline:** "nothing in the catalog fits what is left" is asked once per finished workflow; full auto finishes and keeps it as an open question.

Prompt sizes, measured by building the prompts with hand-written templates (tokens = characters / 3.9; engines without a prompt cache; no model call):

| Request | Full prompt, whole LLD | Slim, sections per step | Slim, template |
|---|---|---|---|
| `docs/sample-lld.md`, step 7 | 12.5K | 8.9K | 7.9K |
| Golden `I003797`, step S3 | 16.9K | 13.2K | 10.2K |
| `docs/sample-lld.md`, six steps | 75.0K (six requests) | 14.3K (one request) | 11.7K (one request) |

The template column was measured before uncited sections were added (next follow-up): they add up to 2,500 characters, about 640 tokens, to a request.

Not measured: accuracy, and the extra output tokens the analysis spends on templates. Both need a model run on the golden cases, before and after.

### Follow-up: validating a generated workflow (2026-12-25)

A generated invoice workflow (Service Bus peek-lock, Liquid, partner API) that the tool reported with 0 errors was checked against its LLD by hand (21 points) and by the two judges.

- **Cause of the largest loss:** the template replaced the LLD even for a short one, so what the LLD states once for the whole workflow (concurrency, tracked property, variables) reached no step. LLDs up to 8,000 characters go whole again; for longer ones up to 2,500 characters of uncited sections come along.
- **Checks that were missing:** a path that does not settle the message (ERR-04, `builder/settlement.ts`), a fact reference left in a property name (FACT-REF), a tracked property the LLD asks for.
- **Judge input:** the quality judge got only `workflow.json` and could not answer criteria that depend on the design. It now gets the design context, the engineer's answers and the settings-file check. The rubric is unchanged.
- **What code cannot settle:** idempotency and correlation depend on the design. When the LLD does not say what prevents duplicates, the engineer is asked, and the judge fails IDEM until there is an answer or a check.

### Not done

- **R-1..R-4:** nothing to fix (see above).
- **R-5:** partly. The repair loop moved to `builder/stepCheck.ts` (`repairRecommendations`, unit tested), but `controller.ts` was not split and grew by about 85 lines net (slim tier and fallback, probe, parallel judges and pass 2).
- **L-1:** the mechanism is in place: `integration-skills/tools/eval/New-GoldenCase.ps1` turns an accepted build into `evals/golden/<id>` (`baseline-unreviewed`), and the eval harness now measures every case there (no unknown types, no dangling references; add a floor to `FLOORS` once its numbers are known). No case was added: that needs a build a person has accepted.
- **A-6 / A-7 parameters:** the 55 new entries carry identity only. A person must add parameter names from a designer export before they become verified.
- **M-3:** needs a live Copilot to measure.
- **P0-3 in CI:** the size guard and the golden floors are tests (`npm test`). The repository has no CI pipeline, so they gate only where `npm test` is run.

# Self improving harness engineering plan

**Status:** Reviewed against the code on 2026-12-25 and implemented in part. [Section 11](#11-review-and-status-2026-12-25) says which claims hold, what is done and what is open. To use the harness: [start here](harness-start-here.md).  
**Purpose:** Make the repository's skill learning and evaluation system easier to use, more accurate, safer to update, and measurably economical with tokens.  
**Related plan:** [Accuracy, token and speed plan](accuracy-and-token-plan.md) owns prompt and build-path accuracy work. This plan covers the wider learning lifecycle, evaluation evidence, skill changes, operating model, and connections between the existing harnesses.

## 1. Goal

Build a dependable improvement loop that can learn from reviewed build outcomes and user corrections, identify repeatable skill gaps, propose focused skill or catalog changes, and show whether each change improves real outcomes without weakening grounding, security, or accuracy.

The system should let an engineer, skill author, and repository maintainer answer these questions without needing to reconstruct the implementation:

1. What is the current published skill version and which harness gates apply?
2. What evidence caused this proposed change?
3. Is the evidence reviewed, calibrated, and sufficient to support the change?
4. What changed in skill behavior, accuracy, and token use?
5. How can the change be rejected or reverted if it causes a regression?

## 2. Deep analysis of the current system

### 2.1 Existing components

| Area | Current location | Current role |
|---|---|---|
| Central governed skills | `integration-skills/skills/` | Source for skill rules, catalog, evals, standards, and generated `SKILL.md` files. |
| Outer learning loop | `integration-skills/tools/learn/` | Collects build evidence, prepares blinded judge packets, checks calibration, groups failures, and drafts Skill Change Proposals. |
| Outer evaluation suite | `integration-skills/tools/eval/`, `integration-skills/evals/` | Runs deterministic golden, validator, readiness, activation, and regression checks. |
| Extension learning loop | `vscode-extension/src/learning/` | Analyzes sanitized observations, forms clusters, proposes candidate operations, measures candidate skills, and applies the policy-controlled publish or review flow. |
| ADF learning loop | `adf-extension/src/learning/` | A parallel implementation of the extension learning system for ADF skills. |
| Shared policy and learning evidence | `integration-skills/learning/` | Hub policy, proposals, failure clusters, promoted decisions, and release records. |
| Harness documentation | `integration-skills/evals/README.md`, `integration-skills/tools/learn/README.md`, `docs/accuracy-and-token-plan.md` | Explains parts of evaluation and learning, but no single entry point explains the whole lifecycle. |
| Token tracking and prompt reduction | `vscode-extension/src/ai/tokenTracker.ts`, `vscode-extension/src/ai/lldContext.ts`, extension settings and `docs/accuracy-and-token-plan.md` | Measures requests and token/cache use and implements context reduction, caching, and prompt fallbacks. |

### 2.2 What is already strong

- Skill changes are not unrestricted model edits. Extension learning uses a constrained operation set, protected skills, text scanning, path checks, risk assessment, and a measured candidate copy.
- Candidate skill changes pass lint, security, eval consistency, grader self-tests, activation checks, golden checks, and golden rebuild checks. Scope and replay checks apply to a learning operation when relevant.
- Shared observations are sanitized, bounded by retention and per-user limits, and grouped before learning. An uncalibrated outer judge is not allowed to contribute counted findings.
- Golden case review status is explicit. A review hash can become stale when expected output or relevant inputs change.
- The hub policy has support, distinct-user, risk, approval, protected-skill, maximum-change, rollback, runner, and reviewed-golden controls.
- A change can be placed on a review branch rather than merged. Releases retain prior content and hashes, and the system has a rollback operation.
- Existing build work already invests in accuracy and token efficiency: prompt sections, slim prompts with full-prompt fallback, catalog assembly, bounded repair, response caching, provider caching, and token tracking.
- Outer-loop tools validate attribution against real rule IDs, mask evidence, preserve blinded judge packets, and require current calibration before a score counts.

### 2.3 Gaps confirmed in the repository

| Gap | Evidence in current tree | Consequence |
|---|---|---|
| Product acceptance evidence is not usable yet | `integration-skills/evals/golden/I002659A/acceptance.json` and `I003797/acceptance.json` have `requirements: []` and `reviewStatus: draft`; the cases are `baseline-unreviewed`. | These cases help detect some regressions but cannot establish product correctness or feed meaningful product criteria to the outer judge. |
| No human-labeled outer-judge calibration corpus is present | `integration-skills/evals/judges/calibration/` has a README but no `cases/` or `result.json`. | The outer judge cannot become calibrated; its verdicts must remain uncounted. |
| The outer judge runner is an external setup requirement | `integration-skills/tools/learn/README.md` says the runner is not built; `.github/workflows/outer-loop.yml` requires `OUTER_JUDGE_RUNNER` and model/family variables. | The outer-loop workflow cannot run until a reviewed runner and model configuration exist. |
| The outer workflow only judges golden cases | `.github/workflows/outer-loop.yml` prepares `-Source golden`; sampled build export exists in tooling but is not wired into the workflow. | Real accepted build evidence is not routinely represented in the outer loop. |
| Skill eval CI coverage is incomplete | `integration-skills/.github/workflows/ci.yml` explicitly says activation/product/NFR/uplift/stability skill evals are not yet in CI. | Some quality claims rely on local or learning-agent gates and can be missed by the central pull-request gate. |
| CI and the outer loop have different duties but are not presented as one operator journey | The commands and prerequisites are documented across eval, learning, calibration, and workflow files. | Contributors have to know which loop to run and what an output does before they can safely update a skill. |
| Token tracking is not clearly part of learning-run acceptance | Build token usage is tracked by the extension, but the candidate skill gate's reported dimensions are primarily functional/eval metrics. | A skill change can pass quality gates without a comparable report of token cost or cost per successful outcome. |
| The two extension harnesses can drift | `vscode-extension/src/learning/` and `adf-extension/src/learning/` contain parallel modules and scripts. | A fix in one host may not reach the other; duplicated code increases review and maintenance cost. |
| Promoted-decision learning is only a documented destination | `integration-skills/learning/promoted-decisions/README.md` describes the process, but no operational collector or promotion gate is identified in the current outer-loop sequence. | Repeatable approved decisions may remain scattered instead of becoming a reviewed candidate standard. |
| New golden evidence needs an explicit operating path | The mechanisms exist, but acceptance rows, human review, review hashes, calibration labels, and real build sampling have separate commands and ownership. | Valuable corrections may never become durable regression coverage. |

### 2.4 Existing token and accuracy work that this plan must preserve

`docs/accuracy-and-token-plan.md` already records measured prompt and build behavior, completed prompt reductions, fallback behavior, model variance handling, and outstanding accuracy measurements. It also records a recent hand-reviewed workflow where a zero-error validator result did not prove semantic correctness. This plan must use that work as an input and must not reintroduce full-context prompts, weaken hard grounding rules, or claim lower token use as a win when correctness or reviewability falls.

### 2.5 Scope boundary

This plan covers the full observe → evaluate → learn → propose → review → publish/rollback cycle and the developer experience around that cycle. It does not replace the existing prompt-level plan or authorize changes to protected governance rules. Code changes, policy value changes, new model/service selection, runner credentials, and review thresholds should be handled in their own implementation changes with the repository's normal review requirements.

## 3. Design principles

1. **Correctness gates savings.** Reduce token use only when reviewed accuracy, grounding, safety, and required output coverage stay within the agreed thresholds.
2. **Separate signal from proof.** Observations, judge outputs, and generated proposals are signals. Reviewed golden outcomes, labeled calibration cases, reproducible evals, and approved decisions are evidence.
3. **Fail closed on missing evidence.** Missing labels, stale calibration, empty acceptance criteria, unsafe inputs, or a failed gate cannot become a successful quality claim.
4. **Keep humans in control of standards.** Models can identify patterns and draft changes; owners decide changes to standards, protected skills, review thresholds, and promotion of unverified facts.
5. **Make every learning change replayable.** Store the source cluster, supporting build/case IDs, baseline skill version, changed files, gate results, token report, owner decision, and release or PR reference.
6. **Use deterministic checks before model judgment.** Static validation, lint, schema checks, literal provenance, and structural comparisons run before model-based evaluation when possible.
7. **Bound the work.** Cap observations, model calls, proposal count, artifact size, and runtime. Show users what was skipped due to a limit.
8. **Keep sensitive evidence out of shared learning.** Sanitize before persistence or model use, store minimal evidence, and test redaction using synthetic secrets and personal data.
9. **Prefer one source of truth.** Where implementations cannot be shared, use explicit parity checks and shared fixtures so VS Code and ADF behavior stays aligned.
10. **Make the common path discoverable.** One concise guide should lead a newcomer to the correct harness command and explain what a pass or block means.

## 4. Target lifecycle

```text
Build / correction / accepted decision
                 |
                 v
Sanitize and classify evidence -----> reject unsafe or low-quality evidence
                 |
                 v
Deterministic checks and reviewed golden cases
                 |
                 v
Calibrated judge (only where deterministic checks cannot decide)
                 |
                 v
Recurring failure cluster or repeated decision
                 |
                 v
Skill Change Proposal + regression eval + token/accuracy report
                 |
                 v
Candidate gate: lint, security, evals, activation, golden, provenance, policy
                 |
                 v
Owner review / policy-authorized publication
                 |
                 v
Release record, monitoring, rollback, and future evaluation
```

Every transition should have a machine-checkable status and a human-readable reason. A failed or incomplete transition should not silently advance.

## 5. Phased implementation plan

### Phase 0 — Baseline, inventory, and operating contract

**Goal:** Agree on what the harness measures, what it is allowed to change, and how current evidence is classified before extending automation.

**Work:**

- Inventory the extension and outer-loop commands, inputs, outputs, gates, side effects, and required credentials in one source document.
- Record the current policy source and distinguish repository policy from extension defaults. Validate that both extension implementations interpret every policy field consistently.
- Define evidence states: `unreviewed`, `reviewed`, `stale`, `calibrated`, `uncalibrated`, `synthetic`, `real-sanitized`, and `rejected`; define which states may count toward each gate.
- Define the run identity and provenance fields that every report must carry: harness version, skill version/hash, model/provider when used, input case IDs, review state, run date, checksums, and redaction status.
- Establish a read-only baseline of token/request counts, gate outcomes, runtime, and case coverage for the current harness. Reuse available token tracker data and existing golden rebuild reports; label estimates separately from provider-reported usage.
- Map the source-of-truth and generated-copy paths for `integration-skills`, `vscode-extension`, and `adf-extension`; identify current duplication and sync boundaries.
- Keep any current working-tree edits out of baseline commits unless their author intentionally includes them. In particular, do not replace or normalize a policy file while analyzing this plan.

**Primary areas:** `integration-skills/README.md`, `integration-skills/tools/learn/README.md`, `integration-skills/evals/README.md`, `integration-skills/learning/policy.json`, `vscode-extension/src/learning/types.ts`, `adf-extension/src/learning/types.ts`.

**Exit criteria:** The command/evidence map is complete; each metric says whether it is measured, estimated, or unavailable; policy ownership and current harness differences are explicit.

### Phase 1 — Trustworthy accuracy evidence

**Goal:** Make quality claims depend on reviewed cases and a calibrated judge, not agreement with unreviewed prior output.

**Work:**

- Review the expected outputs of existing golden cases against their LLDs and record named reviewer/date/hash using the established case review format. If an expected artifact is wrong, fix it before signing off.
- Write one acceptance row per in-scope requirement in both existing golden cases. Each row should identify the source requirement, observable artifact/evidence, pass condition, and applicable NFR IDs; avoid vague or untestable criteria.
- Add masked or synthetic good and bad near-miss builds to the calibration corpus, satisfying the existing minimum case and criterion requirements. Have a second person review negative labels as required by the calibration guide.
- Calibrate the selected outer judge and commit the resulting hashed calibration record through a reviewed change. Keep judge and builder model families separate as the current rule requires.
- Add an explicit acceptance and provenance validator: empty or malformed acceptance data must be reported as “no product coverage” and must not be mistaken for a pass. Reviewed cases should become stale if their LLD, expected output, acceptance rows, or relevant skill baseline changes.
- Improve golden-case creation/review guidance so accepted builds are added with synthetic or masked inputs, a named reviewer, a current review hash, and meaningful acceptance rows.
- Record coverage by integration pattern, workflow/action type, connector, NFR, and review status. Use the coverage report to select the next case rather than adding easy duplicates.

**Primary areas:** `integration-skills/evals/golden/`, `integration-skills/evals/judges/calibration/`, `integration-skills/tools/eval/New-GoldenCase.ps1`, `integration-skills/tools/learn/Test-JudgeCalibration.ps1`, `integration-skills/.github/workflows/ci.yml`.

**Exit criteria:** At least the existing cases have meaningful reviewed acceptance criteria, calibration requirements pass on a current judge input hash, and reports distinguish product accuracy from baseline agreement.

### Phase 2 — Complete the outer-loop execution path

**Goal:** Make outer-loop workflows operational while preserving explicit cost and review control.

**Work:**

- Implement a reviewed runner contract for `agents/outer-judge.agent.md`: input packet schema, output schema, model/family identity, usage reporting, bounded retries/timeouts, and failure behavior. Keep provider credentials in the runner's secret configuration, not in the repository or generated packet.
- Ensure the workflow validates runner path and model identity, calibration freshness, packet completeness, result schema, redaction state, and expected packet count before it accepts scores.
- Connect sampled real-build collection using the existing ledger export tooling only after defining consent, masking, retention, and artifact-access rules. Make golden and sampled-build modes separate, labeled inputs in reports.
- Add human-readable workflow summaries containing case coverage, calibration state, judge usage, failed criteria, cluster changes, and proposals created. Do not include unredacted LLD or evidence text in summary logs.
- Add the cost gate to workflow dispatch: show an estimate or prior-run range before a model-backed run, cap the number of cases/criteria, and require an explicit run choice. Provide a deterministic-only path for contributors who need local checks without model calls.
- Wire low-cost deterministic skill evals into central CI after measuring their runtime. Keep expensive judge and sampled-build runs manual or on an explicitly configured schedule.
- When a guarded regression returns, fail the run with links to the exact case and criterion. Do not create a proposal from an uncalibrated score.

**Primary areas:** `integration-skills/.github/workflows/outer-loop.yml`, `integration-skills/.github/workflows/ci.yml`, `integration-skills/tools/learn/`, `integration-skills/agents/outer-judge.agent.md`.

**Exit criteria:** A maintainer can run deterministic CI checks from a PR and can manually run a calibrated outer judge against reviewed golden cases with bounded, reported usage and reproducible output.

### Phase 3 — Evidence-to-proposal quality and decision promotion

**Goal:** Turn repeated, verified failures into small proposals with direct regression protection and avoid turning noisy feedback into standards.

**Work:**

- Formalize cluster readiness: distinct builds/users, repeat rate, review state, recency, skill version, calibration status, and evidence quality. Treat these as separate fields in reports instead of compressing them into a single eligible flag.
- Require a cluster proposal to link each failure to a criterion, source case/build, rule or declared gap, and a reproduction eval. If no stable reproduction can be produced, classify the proposal as investigation-only.
- Ensure every rule/catalog change proposal includes the relevant skill activation/product/NFR checks and at least one regression case. Keep the automatic change scope within existing allowed operations and protected-skill policy.
- Connect approved decision logs to the promoted-decisions workflow: find repeated decisions across distinct integrations, check that they are not project-specific exceptions, prepare a candidate standard, and require owner approval before a skill proposal changes a standard.
- Make proposal lifecycle states explicit and consistent: draft, evidence-needed, ready-for-review, accepted, rejected, released, and reverted. Preserve status history rather than silently overwriting the reason.
- Add stale proposal detection when baseline skill hashes, relevant rules, case labels, or calibration inputs change.
- Keep rollback rehearsal deterministic: confirm the release file list is safe, verify hashes, and ensure rollback cannot overwrite subsequent owner edits.

**Primary areas:** `integration-skills/tools/learn/Group-Failures.ps1`, `New-SkillChangeProposal.ps1`, `learning/failure-clusters/`, `learning/promoted-decisions/`, `learning/proposals/`, `vscode-extension/src/learning/analyzer.ts`, `operations.ts`, `learner.ts`.

**Exit criteria:** Every proposal is traceable to reviewed evidence and a reproduction check; repeated decisions can be surfaced without becoming standards automatically; rollback and stale-evidence paths are visible and checked.

### Phase 4 — Token-aware learning and evaluation

**Goal:** Measure and reduce harness token cost without accepting accuracy or safety regressions.

**Work:**

- Extend learning and outer-judge run records to include prompt/input, output, cache-read, cache-write, estimated/provider-reported usage, request count, model/provider, and cost when a configured price exists.
- Attribute usage by activity: observation analysis, proposal generation, outer judging, repair/retry, and any summarization. Include calls that fail or are retried so reports do not understate real usage.
- Add a dry-run estimate from case count and historical per-case usage. Require a user-selected cap for judge cases and proposal count; stop cleanly at the cap and report what remains.
- Benchmark token cost per reviewed case and per passed acceptance criterion. Compare candidate and baseline on the same input cases and model settings where possible.
- Add a candidate acceptance rule: no new hard-gate failures; no regression in reviewed accuracy beyond an owner-approved tolerance; no increase in invented literals or missing required evidence; and token or cost improvement only claimed when measurements are comparable.
- Preserve high-value context: governance constraints, source requirement references, catalog shapes, and unknown-value handling. Any context reduction must have an explicit fallback and targeted eval showing the fallback activates for out-of-scope or ambiguous cases.
- Add prompt-size or token ceilings for harness-generated packets and proposal context, with explicit truncation reports. Never truncate required case criteria, attribution IDs, or grounding rules silently.
- Keep deterministic checks and cached measurements available to reduce repeated model calls. Cache keys must include all relevant input, skill, rubric, schema, and model identity; invalidate stale entries on hash changes.

**Primary areas:** `vscode-extension/src/ai/tokenTracker.ts`, `vscode-extension/src/learning/judge.ts`, `proposer.ts`, `learner.ts`, `gate.ts`, `integration-skills/tools/learn/`, `integration-skills/evals/README.md`, `docs/accuracy-and-token-plan.md`.

**Exit criteria:** A learning run report shows comparable quality and usage data, estimates are labeled, cost caps are respected, and no token-saving change can pass by weakening a hard accuracy or safety gate.

### Phase 5 — Cross-extension parity and contributor experience

**Goal:** Make the harness straightforward for contributors and consistent across VS Code and ADF.

**Work:**

- Add one short “start here” workflow with deterministic-only, golden-case, calibration, learning proposal, and maintainer review paths. Link to detailed docs instead of copying policy text.
- Document prerequisites and outcomes for every command: working directory, files read/written, model-call behavior, network requirement, expected artifacts, exit codes, and how to resolve a block.
- Add a dry-run/status command path that reports policy, calibration, golden review readiness, pending observations, stale evidence, and expected side effects without writing proposals or contacting a model.
- Compare the VS Code and ADF learning modules by exported types, defaults, gate IDs, policy parsing, redaction behavior, and run-report schemas. Where safe, move pure learning logic into a shared package; otherwise create shared conformance fixtures and parity checks.
- Add a policy-schema validation and compatibility check so a new policy field cannot be implemented in one extension and silently ignored in the other.
- Use a shared synthetic fixture corpus for sanitization, unsafe paths, policy blocks, stale hashes, gate regressions, publish/review behavior, and rollback behavior.
- Ensure local instructions and the root README point to the central skills/evals source and explain which generated or packaged directories contributors should not edit directly.

**Primary areas:** root `README.md`, `integration-skills/README.md`, `integration-skills/tools/learn/README.md`, `integration-skills/evals/README.md`, `vscode-extension/README.md`, `adf-extension/README.md`, extension learning test trees, packaging/copy scripts.

**Exit criteria:** A new contributor can choose and run the correct no-model or model-backed workflow from the guide; policy and core gate behavior are either shared or parity-checked across both extensions.

### Phase 6 — Operational feedback and continuous maintenance

**Goal:** Keep quality and usability from decaying after the initial implementation.

**Work:**

- Publish a small dashboard or generated report for reviewed case count, coverage gaps, calibration freshness, recurring clusters, proposal aging, gate failures, rollback count, and token use.
- Review cost, quality, and failure trends at a regular owner cadence. Add cases where the evidence shows an uncovered integration pattern or repeated model error.
- Define owners for skills, calibration labels, runner configuration, policy, package parity, and docs. Add a lightweight ownership map to the contributor guide.
- Retire or refresh cases that no longer represent supported platform behavior; keep the reason and review history.
- Recalibrate after judge/rubric/schema/corpus changes as specified by the hash contract. Re-baseline only with reviewed rationale and visible diffs.
- Track unresolved gaps as explicit issues or proposal records with owner and next action; avoid leaving important limitations only in a README “not built yet” list.

**Exit criteria:** Reports remain current, owners are identifiable, stale calibration and case coverage are visible, and accepted changes continue to have a reproducible regression path.

## 6. Acceptance criteria for the completed harness

The harness is considered complete enough for broad team use when all of the following are true:

- A documented, deterministic command path checks skill syntax/integrity, eval schemas, security, and relevant golden regressions without a model call.
- A documented, explicitly selected model-backed path runs only with current calibration and reviewed cases, with usage limits and a clear summary.
- Existing golden cases used to claim accuracy have reviewed expected artifacts and non-empty, testable acceptance criteria.
- Product accuracy, NFR coverage, grounding/provenance, activation, structural similarity, validator findings, and token usage are reported as separate measures.
- A proposed skill change cannot bypass protected-skill controls, safety scans, required evals, review policy, or stale-evidence detection.
- Every accepted change has an auditable link from evidence to cluster/proposal to changed skill files to gate result to release or review branch.
- Token reduction is reported only against a comparable baseline and only when accuracy and hard safety gates do not regress.
- Both extensions either use the same learning implementation or pass the same policy and behavior conformance checks.
- A contributor can follow the start-here guide without knowing internal module names or guessing which command will make model calls or write files.

## 7. Metrics and measurement rules

| Metric | Definition | Measurement rule |
|---|---|---|
| Reviewed case coverage | Reviewed cases / total cases, broken down by pattern and NFR. | Never count stale or baseline-unreviewed cases as reviewed evidence. |
| Product criterion agreement | Passed reviewed acceptance criteria / applicable reviewed criteria. | Report by case and criterion; do not average away a critical failure. |
| Judge calibration | Pass and fail agreement with human labels for the current judge input hash and model. | Both class agreements must meet the existing threshold; stale result means uncalibrated. |
| Grounding failures | Invented literals or unsupported operational facts. | Zero tolerance for hard-coded secrets and fabricated environment-specific values; report other provenance failures individually. |
| Regression rate | Previously passing reviewed criteria that fail on a candidate. | Any new hard-gate regression blocks; all other tolerances require explicit owner approval. |
| Activation quality | Skill route/pick behavior against activation evals. | Keep per-skill results and false-positive/false-negative counts, not only a global score. |
| Token use | Prompt/input, output, cached read/write, calls, and cost if known. | Preserve source labels (`provider`, `tokenizer`, `estimate`); do not compare different bases as exact savings. |
| Quality per token | Reviewed criteria passed per measured token, or equivalent per-case cost measure. | Use the same case set and comparable model/configuration; show confidence/coverage and raw counts. |
| Time to usable result | Elapsed time from command start to reviewable artifact. | Separate deterministic runtime, model wait, and human review time. |
| Proposal yield | Accepted/released proposals / proposals generated. | Segment by evidence state and failure-cluster kind; use for routing improvement, not as a model reward by itself. |

Numeric targets for token reduction, runtime, and coverage should be set after Phase 0 baseline collection. Do not invent targets from estimates. Existing hard requirements such as current calibration thresholds and mandatory safety checks remain in force.

## 8. Implementation order and dependencies

1. **Phase 0** must establish schemas, evidence meanings, and the baseline.
2. **Phase 1** must create trustworthy reviewed product evidence and calibration before judge findings are used for learning.
3. **Phase 2** depends on Phase 1 for meaningful outer-judge execution; deterministic CI improvements can be delivered earlier if their runtime is known.
4. **Phase 3** depends on reliable case IDs, calibration state, and provenance from Phases 0–2.
5. **Phase 4** can instrument usage early, but cost-based claims and gates depend on comparable measurements and reviewed quality evidence.
6. **Phase 5** can progress alongside Phases 0–4, but its command documentation should reflect the final implemented behavior.
7. **Phase 6** begins once the reports and owner map exist and continues as maintenance work.

Recommended first implementation slice: Phase 0 inventory/schema and Phase 1 review of the two current golden cases. This closes the largest trust gap before adding more model automation.

## 9. Risks and controls

| Risk | Control |
|---|---|
| A judge appears confident but is wrong. | Blind packets, current human calibration, separate model families, evidence requirements, and no counted score when calibration is stale. |
| A baseline golden build is mistaken for correct output. | Explicit review state, signed review hash, non-empty acceptance criteria, and reporting agreement separately from accuracy. |
| Token reduction drops a necessary requirement from context. | Hard grounding gates, required section IDs, full-context fallback, targeted mutation evals, and reviewed accuracy comparison. |
| Private data enters shared observations or logs. | Sanitize before persistence, minimize evidence, test redaction, keep artifacts masked, and restrict access/retention. |
| A proposal changes too much at once. | Operation/path allowlists, maximum changes per run, small proposal batches, and per-change plus cumulative candidate gates. |
| VS Code and ADF diverge. | Shared implementation or conformance fixtures covering schemas, defaults, gates, safety, and reports. |
| Model calls create surprise cost. | Explicit manual action, pre-run estimate, configurable case and token caps, no-model path, and per-run usage report. |
| A cost metric is falsely precise. | Label provider-reported versus tokenizer versus character estimate; show unpriced calls and incomparable runs. |
| Stale calibration or case changes leave old results trusted. | Hash all relevant judge, rubric, schema, calibration, expected output, and acceptance inputs; block on mismatch. |
| Automatic publication bypasses standards ownership. | Retain protected skills and risk policy; route owner-required changes to review branch; require owner approval for standards/policy. |

## 10. Documentation map to maintain

- Root overview: `README.md` → product/repo map and link to this plan and start-here guide.
- Skill source and governance: `integration-skills/README.md`.
- Deterministic and golden evals: `integration-skills/evals/README.md`.
- Outer-loop operations: `integration-skills/tools/learn/README.md`.
- Calibration set rules: `integration-skills/evals/judges/calibration/README.md`.
- Token and prompt engineering measurements: `docs/accuracy-and-token-plan.md`.
- Using the harness: `docs/harness-start-here.md`.
- This plan: lifecycle, dependencies, acceptance criteria, metrics, and remaining engineering work.

Keep detailed policy values and mandatory rules in their authoritative policy/skill files. Documentation should link to those sources instead of creating competing copies.

## 11. Review and status, 2026-12-25

Every claim of section 2 was checked against the code by running it. All ten gaps are real. Two were worse than described.

### 11.1 The gaps of section 2.3

| Gap | Verdict | Now |
|---|---|---|
| Product acceptance evidence | Accepted | **Open, a person's work.** The harness reports it: `improve list` names the cases without criteria, and a row left as in the template does not count. All four cases of both products are concerned. |
| Calibration corpus | Accepted | **Open, a person's work.** The judge stays uncounted until then. |
| Outer judge runner | Accepted | **Open.** It needs a decision on model and credentials first. |
| Outer workflow judges golden cases only | Accepted | **Open**, after the two above. Real builds do count already: shared observations feed the learning agent and the improvement list. |
| Skill eval CI coverage | Modified: worse | In this repository no workflow ran at all, because `integration-skills/.github/` is not where GitHub looks. **Done:** `.github/workflows/harness.yml` runs every deterministic check. It protects a branch once the check is required there. |
| No single operator journey | Accepted | **Done:** one command and one guide. |
| Token use is not part of acceptance | Accepted | **Done:** the gate puts the prompts of the golden steps together with the old and the new skills. It refuses mandatory rules that are pushed out, and growth over the limit (`maxPromptGrowthPct`). A learning run reports its own tokens. |
| The two harnesses can drift | Modified: they had | 19 of 25 files differed, and the golden check of the ADF gate looked for `workflow.json`, which ADF cases do not have, so it checked nothing. **Done:** one implementation, the differences in `domain.ts`, checked by `parity`. |
| Promoted decisions | Accepted | **Open.** The repository holds no decision log to build or test a collector with. |
| Operating path for new golden evidence | Accepted | **Done** as far as commands go (`golden add`, `golden review`, `improve list`). The reviews are open. |

### 11.2 What the plan did not see

Found by running the loop:

- One learned rule could push a whole skill out of the build prompts. The gate refuses that now (`prompts`).
- A rule learned into a skill without room was never shown to the model, and still counted as learned. The gate refuses that too (`reach`), and notes and anti-patterns, which no prompt shows, do not count as learned.
- **30 mandatory rules and tables of 15 Logic Apps skills fit no build prompt today**, among them rules for error handling (ERR-10 to ERR-13), for the logging context (LOG-12, GEN-07, GEN-08) and for names in running text (GRD-13). The skill owners decide: `improve start logicapps-rules-hidden`.
- Shared observations could hold values of a design, quoted in the message of a check. They are removed when an observation is written, and again when one is read.
- The model was not told why the gate refused its proposal. It is now, and may correct it once (`maxRepairs`).
- Nothing recorded how well the golden workflows are rebuilt and how long the prompts are. Both baselines are committed now, and CI compares with them.
- What a skill edit cannot solve ended in a run report. It is a list now, and the improvement loop takes the parts that concern the code (`tools/harness`). Its first result: the queue one workflow listens to was held against the triggers of every other workflow of the design (11 of the 15 FACT-MISSING reports of a build).
- An update of the managed skills removed the copy in use before the new one was in place.

### 11.3 The phases

| Phase | State |
|---|---|
| 0 Baseline and contract | Done, except one run identity shared by all reports |
| 1 Trustworthy evidence | Open: criteria, sign-offs and labels are a person's work. The harness says what is missing |
| 2 Outer loop | The deterministic part is done (CI). The judge and its runner are open |
| 3 Evidence to proposal | Done for skills and code, each with a check that shows the effect. Open: promoted decisions, stale proposals |
| 4 Token-aware learning | Done for the learning agent and the improvement loop. Open for the outer judge |
| 5 Parity and contributor experience | Done |
| 6 Operation | `status` and `improve list` replace the dashboard. Open: a regular look at them by an owner |

Of the acceptance criteria in section 6, two are open: the model-backed path (outer judge), and reviewed golden cases with real criteria. Until the second is done, the golden numbers show agreement with an earlier build, not accuracy.

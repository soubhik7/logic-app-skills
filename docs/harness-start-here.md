# The harness: start here

The two builders (Logic Apps and Data Factory) get better from use. What goes wrong in builds, and what the checks measure, becomes a list. An item of that list becomes a small change to the **skills** or to the **code**. The harness compares the change with the version before it, and a person reviews and merges it.

This page tells you which command to use. You do not need to know the modules behind it.

## Once

You need Node 20 or newer and git. In the root of the repository:

```
npm --prefix vscode-extension ci
npm --prefix vscode-extension/webview-ui-src ci
npm run harness -- status
```

The Data Factory extension uses the same packages, so there is nothing else to install. If your shell swallows the `--` (some versions of PowerShell do), type `node tools/harness/cli.js` instead of `npm run harness --`.

## What do you want to do?

| I want to… | Command |
|---|---|
| see where both products stand | `npm run harness -- status` |
| know whether my change can be merged | `npm run harness -- check` |
| the same, without the test suites | `npm run harness -- check --quick` |
| see what should get better, and who can do it | `npm run harness -- improve list --fetch` |
| work on one of those | `npm run harness -- improve start <id>` |
| improve something that is not in the list | `npm run harness -- improve start --title "…" --evidence "…" --product logicapps --area code` |
| run some tests of one product | `npm run harness -- test adf fact` (every test file with "fact" in its name) |
| copy a change of the shared learning code to the other extension | `npm run harness -- parity --write` |
| add a build that works as a golden case | `npm run harness -- logicapps golden add <id> --lld <file> --project <folder>` |
| sign a golden case off | `npm run harness -- logicapps golden review <id> --by "<your name>"` |

`logicapps` and `adf` name the product. `npm run harness` alone lists every command, `npm run harness -- logicapps help` those of a product.

**No command calls an AI model**, except the agent you name yourself with `--agent`. Nothing is merged by a command, and nothing is pushed without `--push`.

## Improving something, step by step

```
npm run harness -- improve list --fetch
npm run harness -- improve start logicapps-rules-hidden
```

`start` makes a checkout of its own under `.harness/<id>/tree`, on a new branch, and writes a short task text next to it (`TASK.md`, 2,000 tokens at most): what was seen, where to look, what is checked, and what earlier attempts learned. Your own files are not touched.

Then make the change in that folder. Do it yourself, or give it to an agent. Any command that reads a task from its standard input will do:

```
npm run harness -- improve run <id> --agent 'claude -p --permission-mode acceptEdits --allowedTools "Bash(node *)" --max-budget-usd 5 --output-format json'
```

An agent gets 30 minutes and two attempts (`--minutes`, `--tries`). After the first it is told what the check refused. In Claude Code, `/improve <id>` does the same in your session.

```
npm run harness -- improve check <id>
npm run harness -- improve finish <id> --lesson "What the next person should know"
```

`finish` makes one commit on the branch and removes the checkout. Push the branch and open a pull request as usual. If it does not work out, `improve drop <id> --lesson "…"` keeps the change as a patch file, and tells the next attempt why.

Work on **code** goes on a branch `improve/…`, and its lesson is kept in `tools/harness/journal/`. A finding that was fixed leaves the list, and comes back when a newer version of the extension still reports it. Work on **skills** goes on a branch `proposal/SP-…`, with the text of the proposal ready for the skill owner (`governance-skills`, GOV-06). Version, changelog and audit log stay with the owner.

`improve start` begins with your last commit. Changes you have not committed are not in it, and it says so.

## What a change has to pass

| | Code | Skills |
|---|---|---|
| **It really helps** | a new test fails on the old code and passes on the new | there is less of what was found |
| **Accuracy** | the golden workflows are rebuilt at least as well as before, step by step | the same, and every other eval of the learning gate: lint, security, activation, validator findings |
| **Tokens** | the build prompts grow by 1% at most | by 3% at most, and no mandatory rule is pushed out of them |
| **Nothing is lost** | every test passes; tests are only added; old tests pass in their old form | mandatory rules keep their id and level; eval cases are only added |
| **It stays in its lane** | source, tests, changelog and README of the extensions | `assets` and `evals` of skills that are not protected |
| **Nothing leaks** | no secrets, no personal data | the same |

Three things are out of reach for this loop, and a person changes them: the checks themselves, the code that protects the data of designs, and the protected skills (`governance-*`, `quality-gates`, the validator).

A person can overrule three of the checks with a reason, which is committed with the change: `--accept proof="only a rename"`, also `old-tests` and `prompts`.

## What the builders learn on their own

When a skills hub is connected (extension settings, `hub.*` and `learning.*`), the builder shares what happened in builds: catalog ids, steps that were changed or skipped, results of checks. Never document text, values of a design, secrets or personal data. When several builds of different people show the same thing, the learning agent proposes a change to the skills. The change passes the same gate as above. It is told once why the gate refused it, and may try again.

Who publishes is decided by the hub's policy (`integration-skills/learning/policy.json`). As long as fewer than five golden cases are signed off, every learned change waits for a skill owner on a review branch. Two fields can be added to the policy: `maxPromptGrowthPct` (default 3) limits how much learned text may add to the prompts, and `maxRepairs` (default 1) how often a refused change is tried again.

What an edit of the skills cannot solve is not lost: it is in `improve list`.

## What only a person can do

No agent does these, and no command does them for you. `improve list` says how many are open.

| What | How | Why it matters |
|---|---|---|
| Write acceptance criteria | one row per requirement in `evals/golden/<id>/acceptance.json` | without them nothing says that the expected files meet the design |
| Sign golden cases off | compare `expected/` with the design, then `golden review <id> --by "<name>"`; do this after the criteria, a later change makes it stale | until then the golden numbers show agreement with an earlier build, not accuracy |
| Label the calibration set | `calibration scaffold <case>`, see [its guide](../integration-skills/evals/judges/calibration/README.md) | the findings of the judge do not count before that |
| Verify an operation | add it to the registry of `governance-grounding` with its evidence | the builder marks it UNVERIFIED in every build |
| Merge | review the branch | |

## When a check says no

| It says | Do this |
|---|---|
| `not the same in both extensions` | You changed one copy of a shared file: `npm run harness -- parity --write`. A difference that is really about one product belongs in `src/learning/domain.ts`. |
| `the new tests pass on the old code too` | The test does not show the problem. Write one that fails without your change. |
| a golden step is lost or built less well | The step and the value are named. Correct the change. If the expected file is wrong, that is a change for the case and its reviewer. |
| the prompts grew | Replace text instead of adding to it, or put the rule into the code. If the text is worth it: `--accept prompts="why"`. |
| `… no build prompt any more — a mandatory rule the model never sees` | The skill has more mandatory text than its room in the prompt. Say it in fewer words, or move it to another skill. |
| a baseline no longer fits, and the change is intended | `npm run harness -- <product> golden baseline`, or `prompts baseline`. Commit the file, and justify every number that got worse. |
| `packages are not installed` | The command to type is in the message. |

## Good to know

- **Exit codes:** 0 is fine, 1 means a check said no, 2 means the command was not understood.
- **Time:** `check` takes one to three minutes on a laptop, `check --quick` less than one, `improve check` one to three. No network is used, except by `--fetch`, `--push` and your agent.
- **What is written:** `improve` writes to `.harness/` (ignored by git) and to branches. `parity --write`, `skills build`, the `baseline` commands, and the `golden` and `calibration` commands that add, sign or store something write to your working tree. Everything else only reads.
- **Agents:** an agent runs with your rights on your computer. The task quotes what other people's builds reported, and marks it as data. Give the agent no more permissions than it needs, and read the change before you push it.
- **Cost:** `npm run harness -- logicapps prompts` shows the size of the build prompts and the rules that fit in none. A learning run names its tokens in its report. The tokens of your agent are shown when it prints them (`--output-format json` in Claude Code).
- **CI:** [harness.yml](../.github/workflows/harness.yml) runs the same `check` for every pull request.

## More

| About | Read |
|---|---|
| golden cases, baselines, the rebuild | [integration-skills/evals/README.md](../integration-skills/evals/README.md) |
| changing a skill by hand | [integration-skills/README.md](../integration-skills/README.md) |
| the outer judge and failure clusters | [integration-skills/tools/learn/README.md](../integration-skills/tools/learn/README.md) |
| accuracy and tokens of the builders | [accuracy-and-token-plan.md](accuracy-and-token-plan.md) |
| the plan behind the harness, and what is still open | [self-improving-harness-plan.md](self-improving-harness-plan.md) |

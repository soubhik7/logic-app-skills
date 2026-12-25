# Judge rubric - design-lld-readiness

Judge (product-judge / llm-judge) answers yes/no per criterion with evidence (file:line or JSON pointer), JSON only
(`skills/quality-judging/assets/verdict.schema.json`). Deterministic graders in `product.json` cover what they can;
the judge covers the rest and confirms intent. No evidence = no.

## Rule criteria (must / mustNot rules of the skill)

| Id | Level | Criterion |
|---|---|---|
| LLDR-01 | must | Classify every workflow in the LLD with LLDR-DT-pattern before checking facts; never check facts against a capability the workflow does not actually need. |
| LLDR-02 | must | Every requiredFact with severity BLOCKER that is MISSING or AMBIGUOUS and not yet answered/assumed stops Gate A (exit 3); never let an agent proceed to build past an open BLOCKER. |
| LLDR-03 | mustNot | Invent an lldRef. A fact is FOUND only when the agent can quote or cite the exact LLD section/row; otherwise it is MISSING or AMBIGUOUS (governance-grounding). |
| LLDR-04 | must | Re-running readiness after answers are added must preserve every previously answered/assumed/out-of-scope row in questions.json; only add new rows or flip open -> answered/assumed, never silently drop a row. |
| LLDR-05 | must | A MINOR fact accepted without an explicit answer is recorded as ASSUMED-DEFAULT (status assumed) with the exact default text from capabilities.json, and needs an approvals.json entry (skills/orchestration-lld-build/scrip |
| LLDR-06 | must | readiness.json and questions.json key every row by workflow id + capability id + factId, so the same fact asked for two different workflows (e.g. two SFTP triggers) is two rows, not one. |
| LLDR-08 | must | Only MINOR facts may be approved as ASSUMED-DEFAULT (skills/orchestration-lld-build/scripts/Approve-AssumedDefaults.ps1 rejects BLOCKER/MAJOR); those always need an explicit answered row (B-203). |
| LLDR-09 | must | When a solution/workflow spec copies a value from an answered or assumed questions.json row, cite the question id (e.g. artifact lldRefs entry 'Q12') instead of writing a bare literal, so the grounding evidence register  |

## NFR criteria

| NFR | Check |
|---|---|


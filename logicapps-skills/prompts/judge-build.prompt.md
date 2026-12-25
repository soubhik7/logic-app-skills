---
description: "Judge a finished build - product judge and LLM judge - and summarise the verdicts"
agent: "orchestrator"
---

Judge the build of integration `${input:integration}`:
1. Run subagent `product-judge` (requirement by requirement against the LLD and acceptance criteria).
2. Run subagent `llm-judge` (engineering quality rubric, skill `quality-judging`).
3. Show both JSON verdicts and a table of failed criteria with evidence. Do not fix anything.

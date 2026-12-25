# Skill Change Proposal SP-<yyyymmdd>-<slug>

| Field | Value |
|---|---|
| Type | NEW-SKILL / CORRECTION / REGISTRY-PROMOTE / REGISTRY-ADD / VALIDATOR / AMEND / STANDARD / CONFLICT |
| Status | DRAFT-UNVERIFIED / READY-FOR-REVIEW |
| Raised by (agent/person) | |
| Project / task context | (workflow or Design Brief reference) |
| Skills version in use | (from .skills-lock.json) |
| Affected skills / files | |
| Affected projects / workflows | |
| Required approver | (owner group from skills-ownership.json) |
| Proposed version bump | patch / minor / major |

## 1. Problem / gap
What was needed or found wrong, and what happened (error text, wrong output, missing capability). Quote the skill line if a CORRECTION or CONFLICT.
Coverage check done: which skills/registry entries were searched and why they do not cover it.

## 2. Evidence (mandatory; synthetic values only)
- Repo files (path:line) of a working/validated implementation:
- Designer-export JSON (paste minimal shape):
- Official doc URL + exact quote + date retrieved:
- Validator output / run result (redacted):
- What was NOT verified:

## 3. Proposed change
For NEW-SKILL: full `assets/rules.json` draft (description, summary, whenToUse, rules with ids/levels, procedure, decisionTables, templates, examples, checklist) conforming to `logicapps-catalog/assets/schema/skill.schema.json`.
For others: unified diff or exact replacement text.
For registry: exact JSON entries and tier.
For CONFLICT: current approved text, conflicting evidence, proposed resolution. The approved version stays in force until owners decide.

## 4. Impact and compatibility
Skills that reference this; validator behaviour change; migration for existing workflows; breaking or not.

## 5. Tests / validation examples
How a reviewer can confirm (sample workflow, validator command, expected result). Results obtained by the proposer:

## 6. Risk / security
Does it weaken any mandatory rule? Any secrets/PII in examples? Any new commands or tools the agent would run?

## 7. Reviewer decision (owners fill)
Approved / Changes requested / Rejected - version assigned - changelog line - audit-log entry added.

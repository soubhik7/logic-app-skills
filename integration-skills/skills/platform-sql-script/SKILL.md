---
name: platform-sql-script
description: "Generate the T-SQL scripts an integration needs from the LLD database section (the 'DB Configurations' / data-model part): idempotent create scripts for tables, indexes, stored procedures and seed/lookup rows, one file per object in deploy order, a rollback note, and the app-setting NAMES and connection method the Logic App uses. Names, columns and types come only from the LLD or answered questions; anything unstated is a <TODO:...> and an open question. Use when the solution spec has an artifact of type sql-script. Create mode only; never executes SQL."
metadata:
  title: "SQL scripts (create mode): tables, stored procedures, seed data from the LLD DB section"
  status: "proposed"
  since: "2.1.0"
  phase: "build"
  source-phase: "build"
  profiles: "A,B"
  group: "platform"
  legacy-name: "logicapp-sql-script"
---

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->

# SQL scripts (create mode): tables, stored procedures, seed data from the LLD DB section

LLD DB section -> object list -> idempotent CREATE scripts (one file per object, numbered deploy order) + seed data + rollback note -> hand over to the DBA/pipeline owner. No SQL is run; no credentials or connection strings are written.

## When to use

- A solution spec contains an artifact of type sql-script
- The LLD has a DB configuration / data model section with new tables, stored procedures or lookup data
- A workflow calls a stored procedure that does not exist yet

## Not for

- Objects that already exist in the target database (report EXISTS; update mode is not available)
- Running or deploying SQL (DBA team / pipeline: platform-cicd-deployment)
- Calling SQL from a workflow: the SQL connector actions in logicapps-actions-connector
- Cosmos DB or other stores

## Load first

Read these skills before this one: `standards-project`, `governance-grounding`.

## Inputs

- LLD DB section: tables (columns, types, nullability, keys), stored procedures (parameters, result), lookup/seed data, indexes
- Gap-intake or question answers for artifact:sql-script (server/database per environment, existing objects, auth, deployment owner)
- Existing sql/ folder in the repo, if any (inspected first)

## Rules

Levels: must / mustNot are mandatory; should is the default unless an approved decision says otherwise.

- **SQL-01** `mustNot` - Alter or drop an existing object, or overwrite an existing script; create mode only (guarded CREATE).
- **SQL-02** `mustNot` - Invent names, columns, types, lengths, keys or procedure parameters; take them from the LLD or an answer, otherwise <TODO:...> and a question.
- **SQL-03** `mustNot` - Write credentials, connection strings, server passwords or real production data into scripts, seed data or the README; names of settings only.
- **SQL-04** `must` - Scripts are idempotent (IF NOT EXISTS / CREATE OR ALTER where the platform supports it) and contain no DROP of data-bearing objects.
- **SQL-05** `must` - Never run the scripts or connect to a database from this skill; the DBA team or pipeline deploys.
- **SQL-06** `should` - Prefer managed-identity authentication for the Logic App connection; state the method from the LLD or question, else open question.
- **SQL-07** `should` - Parameterised stored procedures only; no dynamic SQL built from caller input.

## Procedure

1. **List the objects the LLD DB section names (tables, procedures, seed data). Every object, column, type and parameter must trace to an LLD reference or a question id; otherwise <TODO:...> and an open question (SQL-02).**
2. **Check the target: if sql/ already holds a script for an object, or the gap intake says the object exists, report EXISTS and stop for it (SQL-01).**
3. **Order by dependency (tables, then indexes/constraints, then procedures, then seed data) and number the files.**
4. **Write each script from SQL-T-table / SQL-T-proc / SQL-T-seed: existence-guarded so a re-run does nothing harmful.**
5. **Write sql/README.md (SQL-T-readme): deploy order, rollback note, deployment owner, the Logic App connection method and the app-setting NAMES (no values).**
6. **Do not execute anything. Hand over to the deployment owner; list UNVERIFIED items (types or constraints the LLD left open).**

## Outputs

- `sql/<NN>_<object>.sql` - One idempotent script per object, numbered in deploy order
- `sql/README.md` - Object list, deploy order, rollback note, who deploys, settings the Logic App uses (names only), UNVERIFIED items

## Contract (capability routing)

- Provides: `artifact:sql-script`
- Modes: create
- Produces: `sql/<NN>_<object>.sql`, `sql/README.md`

## Checklist

- [ ] **SQL-CL-1** Every object, column and parameter has an LLD ref or question id
- [ ] **SQL-CL-2** Nothing existing overwritten or dropped; scripts idempotent
- [ ] **SQL-CL-3** No credentials or connection strings anywhere
- [ ] **SQL-CL-4** Deploy order and rollback note present; nothing executed

## References

Open only the file you need:

- [references/templates.md](references/templates.md) - SQL-T-table Table script; SQL-T-proc Stored procedure script; SQL-T-seed Seed / lookup rows; SQL-T-readme sql/README.md
- [references/notes.md](references/notes.md) - background and verified shapes by topic

## Related skills

`orchestration-lld-build`, `logicapps-actions-connector`, `logicapps-settings-connections`, `quality-security-review`, `platform-cicd-deployment`, `standards-shared-assets`

## Next

`logicapps-validate`, `quality-security-review`, `platform-cicd-deployment`

Machine-readable rules: `assets/rules.json`.

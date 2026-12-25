<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# SQL scripts (create mode): tables, stored procedures, seed data from the LLD DB section - templates

## SQL-T-table - Table script

```sql
-- <NN>_<table>.sql   LLD ref: <section>
IF OBJECT_ID(N'<schema>.<table>', N'U') IS NULL
BEGIN
    CREATE TABLE <schema>.<table> (
        <column> <type from LLD> <NULL|NOT NULL>,   -- LLD ref
        CONSTRAINT <PK_name> PRIMARY KEY (<key columns from LLD>)
    );
END
```

## SQL-T-proc - Stored procedure script

```sql
-- <NN>_<proc>.sql   LLD ref: <section>
CREATE OR ALTER PROCEDURE <schema>.<proc>
    @<param> <type from LLD>
AS
BEGIN
    SET NOCOUNT ON;
    -- <TODO:body from LLD>
END
```

## SQL-T-seed - Seed / lookup rows

```sql
-- <NN>_seed_<table>.sql   rows exactly as listed in the LLD
IF NOT EXISTS (SELECT 1 FROM <schema>.<table> WHERE <key> = <value>)
    INSERT INTO <schema>.<table> (<columns>) VALUES (<values from LLD>);
```

## SQL-T-readme - sql/README.md

```text
Objects and deploy order: <NN file - object - LLD ref>
Rollback: <what to do; nothing is dropped automatically>
Deployed by: <team/pipeline>   Logic App connection: <method> via settings <names only>
UNVERIFIED / open questions: <list>
```

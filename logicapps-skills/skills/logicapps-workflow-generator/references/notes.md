<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Logic App Workflow Generator (spec → output folder) - notes

## Spec file location

Place spec files in <project-repo>/spec/<name>.spec.json; generated output always goes to <workspace-root>/src/<project.name>/ (sibling of skills-logicapp; one top-level folder per LLD/project, e.g. src/lucernex-journalentry/). Never writes into .

## Profile A logging

When workflow.logging.sink=commonLogger the generator inserts Set_SourceData (blank string), Set_LoggingData (GEN-07), three logger Http calls from pattern.logging.commonLogger and the three Handle_Logger_Function_Error-* Compose terminators from pattern.loggerIsolation. logging.entity is no longer used.

## Service Bus Catch (Profile A)

Catch includes Filter_Try_Scope_Errors (Query), Format_Errors (Select), Calling_Logger_Function_-_Error2 (Http), Condition-Check_Recoverable_Error (If: Dead-letter vs Complete), Terminate (Failed). Shapes from catalog pattern.catchErrorFilter + pattern.sbDisposition.

## UNVERIFIED tier handling

documentedUnverified shapes are inserted but tagged in the report; the user must verify in the designer before promoting to a higher environment.

## step.kind=raw

Use raw only for connector operations taken directly from a designer export (and run Add-SkillKnowledge.ps1 afterwards to add them to the catalog).

## Source of the 4.1.0 changes

user decisions 2026-12-01 + reference builds P2F/SF + Solace Publishing Application Header Standard (S/4 ASAPIO)

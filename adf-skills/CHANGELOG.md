# Changelog

## Unreleased

Learned from the export of a solution that is in use. Only shapes were taken over; names and values are synthetic. Waits for the review of the skill owners.

- **Registry**: seven activity types are `verifiedInRepo` (Copy, Lookup, IfCondition, SetVariable, ExecutePipeline, WebActivity, SqlServerStoredProcedure). New lists `linkedServiceTypes` and `datasetTypes`. No trigger type is verified: the export had none.
- **Catalogue**: new entries for Azure SQL with SQL authentication, OData (linked service and dataset), self-hosted and managed VNet integration runtimes, and an incremental load with watermark and staging table. Copy has `translator`, Web has `connectVia`.
- **Fixed**: the Azure SQL table dataset declared FolderPath and FileName but read SchemaName and TableName.
- **Rules**: STD-07 and VAL-05 (linked service, dataset, trigger, pipeline, in that order), LS-07 (server certificates are checked), INC-06 (the watermark moves only after the load succeeded).
- **Golden cases**: new `ADF-GC-003` (synthetic, unreviewed). `ADF-GC-002` has the linked service and the dataset its pipeline names.

## 1.0.0

- First release of the Azure Data Factory skills pack: 32 skills (rules.json is the source of truth, SKILL.md is rendered from it) and the catalogue of activities, triggers, linked services, datasets, patterns, expressions and standards.
- Catalogue evidence is documentation based (documentedUnverified / coreWdl); no entry is verifiedInRepo yet. Add verified entries through the learning flow from real ADF Studio exports.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# APIM API (front door for a Logic App: Swagger, operation policies, named values, pipeline config) - notes

## Reference

Layout and naming mirror the reference repo magento-petc-transactionalhistory-sys (Src/APIM and pipelines/Utilities/APIM). The pipeline folder layout is UNVERIFIED in this library until compared with the platform pipeline.

## Known gap

The reference stores trigger sig values as plain named values for non-DEV environments; this skill requires Key Vault backed named values (APIMA-01).

---
applyTo: "**/*.bicep,**/*.bicepparam"
description: "Bicep infrastructure (Service Bus, Cosmos DB, Functions, APIM, Logic Apps)"
---

# Bicep infrastructure (Service Bus, Cosmos DB, Functions, APIM, Logic Apps)

Rules for Bicep (skill `platform-infra-bicep`; identity and Key Vault: `platform-infra-bicep` + `quality-security-review`).

- Service Bus entities: lock duration > worst-case run time (REL-02); duplicate detection or an idempotency check for redelivery (REL-03); sessions only with an approved decision.
- Managed identity + RBAC role assignments instead of connection strings / keys (SEC-01).
- Tier / SKU / RU throughput from the LLD volumes or an approved decision (COST-01); never a guessed size.
- Every resource name comes from the LLD naming or an approved decision; record new ones with Add-DecisionEntry.ps1.
- The validate-on-write hook runs `bicep build`; fix every error and BCP warning.

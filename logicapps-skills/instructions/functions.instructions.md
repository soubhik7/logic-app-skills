---
applyTo: "functions/**/*.cs,functions/**/*.csproj,functions/**/host.json,**/*.Functions/**"
description: "Azure Functions (isolated worker)"
---

# Azure Functions (isolated worker)

Rules for Azure Functions (skill `functions-app`).

- .NET isolated worker; managed identity for bindings; settings via app settings / Key Vault references (SEC-01).
- Service Bus triggered functions settle messages explicitly or rely on autoComplete deliberately (approved decision); idempotent on redelivery (REL-03).
- Unit tests (xUnit) for every function; run `dotnet test` before Gate B.

<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Azure Function App (isolated .NET) called from a Logic App - templates

## FA-T-program - Program.cs (isolated worker)

```csharp
using Microsoft.Extensions.Hosting;
var host = new HostBuilder().ConfigureFunctionsWebApplication().Build();
host.Run();
```

## FA-T-function - One HTTP function per operation

```csharp
public sealed class <Operation>Function
{
    [Function("<Operation>")]
    public async Task<HttpResponseData> Run([HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "<operation>")] HttpRequestData req, CancellationToken ct)
    {
        // authentication is enforced by App Service authentication (Entra), not by function keys (FA-03)
        // 1 deserialize <Operation>Request  2 validate (400 + problem body)  3 do the work  4 return <Operation>Response
        throw new NotImplementedException("<TODO:logic from LLD>");
    }
}
```

## FA-T-settings - Settings table (names only)

```text
| Setting | Purpose | Secret? | Source |
| <Name> | <what it holds> | no / Key Vault reference | LLD section / question id |
```

## FA-T-callstep - Workflow-spec step that calls the Function App

```json
{ "id": "<S>", "name": "Call_<Operation>_Function", "kind": "http", "method": "POST",
  "setting": { "uriSetting": "<FunctionAppBaseUrlSetting>" },
  "auth": { "type": "ManagedServiceIdentity", "audienceSetting": "<FunctionAppAudienceSetting>" },
  "inputs": { "path": "/api/<operation>", "body": "@<request expression>" } }
```

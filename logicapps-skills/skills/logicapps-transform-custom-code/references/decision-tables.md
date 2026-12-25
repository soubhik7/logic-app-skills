<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Custom Code Transforms - decision tables

## CODE-DT-options - Options

| option | language | codeLives | useFor | avoidWhen | tier |
|---|---|---|---|---|---|
| Inline Code (JavaScriptCode) | JavaScript (Node) | file next to workflow.json (skill) / inline code (authored example) - CONFLICT, verify | small parse/format/regex/array logic < ~50 lines | long runtime, npm packages, big payloads, secrets | documentedUnverified |
| C# script (CSharpScriptCode) | C# (.csx) | file next to workflow.json (preview in places) | small .NET logic, BCL only | production-critical until GA is confirmed | documentedUnverified |
| Local function (InvokeFunction) | C# (.NET 8) | functions project compiled into the Logic App package (StarterKit: functions/, LogicAppFolderToPublish ../logicapp) | reusable libraries, NuGet, unit-testable, moderate heavy logic, binary output (PPTX) | a separate team/lifecycle owns the code | verifiedInRepo (B) |
| Azure Function (Function or Http) | any | separate Function App + pipeline | heavy compute, shared across apps, large files, own scaling | simple snippets (extra hop, latency, cost) | coreWdl |

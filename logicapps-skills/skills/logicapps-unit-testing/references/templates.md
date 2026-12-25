<!-- Generated from assets/rules.json by tools/governance/ConvertTo-SkillMd.ps1 - edit rules.json, not this file. -->
# Unit Testing (workflow unit tests with mocks, map tests, test cases) - templates

## UT-T-csproj - Unit test project (package versions UNVERIFIED - confirm against the project before use)

Target path: `Src/Test/Unit/Unit.csproj`

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="<TODO:version>" />
    <PackageReference Include="MSTest.TestAdapter" Version="<TODO:version>" />
    <PackageReference Include="MSTest.TestFramework" Version="<TODO:version>" />
    <PackageReference Include="Microsoft.Azure.Workflows.WebJobs.Tests.Extension" Version="<TODO:version>" />
    <PackageReference Include="DotLiquid" Version="<TODO:version>" />
  </ItemGroup>
  <ItemGroup>
    <None Update="TestData\**\*" CopyToOutputDirectory="PreserveNewest" />
  </ItemGroup>
</Project>
```

## UT-T-workflow - Workflow unit test skeleton (API names from Microsoft docs, UNVERIFIED in this repo; generate one test with the VS Code 'Create unit test' command from the workflow and align names with its output)

Target path: `Src/Test/Unit/Workflows/<WorkflowName>Tests.cs`

```csharp
[TestClass]
public class <WorkflowName>Tests
{
    // TestExecutor points at the Logic App project root and the workflow name (see the generated sample)
    private TestExecutor TestExecutor;

    [TestInitialize]
    public void Init() { this.TestExecutor = new TestExecutor("<workflow folder>/testSettings.config"); }

    // <caseId> <scenario> - traces to <action name / LLD ref>
    [TestMethod]
    public async Task <WorkflowName>_<caseId>_<Scenario>()
    {
        var trigger = new <TriggerName>Mock(outputs: new <TriggerName>MockOutput { Body = Load("<caseId>.input.json") });
        var actions = new Dictionary<string, ActionMock>
        {
            { "<DeliveryActionName>", new <DeliveryActionName>Mock(status: TestWorkflowStatus.Succeeded, outputs: new <DeliveryActionName>MockOutput { StatusCode = HttpStatusCode.OK }) }
        };
        var run = await this.TestExecutor.Create().RunWorkflowAsync(testMock: new TestMockDefinition(trigger, actions));
        Assert.AreEqual(TestWorkflowStatus.Succeeded, run.Status);
        Assert.AreEqual(TestWorkflowStatus.Succeeded, run.Actions["<DeliveryActionName>"].Status);
    }
}
```

## UT-T-xslt - XSLT map test

Target path: `Src/Test/Unit/Maps/<MapName>Tests.cs`

```csharp
[TestMethod]
public void <MapName>_<caseId>_<Scenario>()
{
    var xslt = new XslCompiledTransform(); xslt.Load(MapPath("<map>.xslt"));
    var output = new StringWriter();
    using (var reader = XmlReader.Create(DataPath("<caseId>.input.xml"))) { xslt.Transform(reader, null, output); }
    Assert.AreEqual(Normalize(File.ReadAllText(DataPath("<caseId>.expected.xml"))), Normalize(output.ToString()));
}
```

## UT-T-liquid - Liquid map test (DotLiquid)

Target path: `Src/Test/Unit/Maps/<MapName>Tests.cs`

```csharp
[TestMethod]
public void <MapName>_<caseId>_<Scenario>()
{
    var template = Template.Parse(File.ReadAllText(MapPath("<map>.liquid")));
    var content = Hash.FromDictionary(new Dictionary<string, object> { { "content", JsonToDictionary(DataPath("<caseId>.input.json")) } });
    var output = template.Render(content);
    JsonAssert.AreEquivalent(File.ReadAllText(DataPath("<caseId>.expected.json")), output);
}
```

## UT-T-cases - Test-case matrix (docs/test/<solution>.unit-test-cases.md)

```markdown
| Case id | Target (workflow / map) | Scenario | Mocked trigger / input | Mocked action results | Expected | Traces to (action / LLD ref) | Test method | Status |
|---|---|---|---|---|---|---|---|---|
```

## UT-T-report - Unit test report

```text
Cases planned / written / passing / failing (numbers from dotnet test output)
Branches and Catch paths covered; list any workflow branch with no case and why
Maps covered and sample sources
Framework API names confirmed against a generated VS Code sample (yes/no)
Not verified: behaviour against real connectors, real SFTP/Service Bus, deployed settings
Known limitations
```

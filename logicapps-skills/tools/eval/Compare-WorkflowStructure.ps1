<#
.SYNOPSIS
  Structural workflow diff scorer (B-604). Compares a generated Logic App project with an expected (golden) one on structure only:
  trigger, action types/operations, action names, runAfter graph, connections used and app settings referenced.
  Formatting, key order, whitespace and '-style escaping are ignored because both sides are parsed, never text-diffed.
.DESCRIPTION
  Per workflow (matched by folder name) every component is scored 0..1 with a Dice coefficient (2|A and B| / (|A|+|B|), two empty sets = 1),
  then weighted:  trigger 15, actionKinds 30, actionNames 15, runAfterEdges 25, connections 10, settings 5.
  Project level adds: workflowFolders (present in both), connectionKeys (connections.json), settingNames (Devsettings.json).
  A workflow present on one side only scores 0 and is listed under missing / extra.
.PARAMETER Expected  Golden project folder (contains wf-*).
.PARAMETER Actual    Generated project folder.
.PARAMETER OutFile   Optional path for the JSON result.
.PARAMETER MinMatch  With -Fail, exit 1 when the overall percentage is below this (default 90).
.PARAMETER Fail      Enable the exit-1 threshold.
.OUTPUTS  Markdown summary on stdout; JSON to -OutFile. Exit 0 ok / 1 below threshold / 2 bad input.
.EXAMPLE
  powershell -NoProfile -File tools/eval/Compare-WorkflowStructure.ps1 -Expected evals/golden/I002659A/expected -Actual src/Interfaces/generated/lucernex-journalentry
#>
param(
    [Parameter(Mandatory = $true)][string]$Expected,
    [Parameter(Mandatory = $true)][string]$Actual,
    [string]$OutFile = '',
    [double]$MinMatch = 90,
    [switch]$Fail
)
$ErrorActionPreference = 'Stop'
foreach ($p in $Expected, $Actual) { if (-not (Test-Path $p)) { Write-Host "ERROR folder not found: $p"; exit 2 } }
$utf8 = [System.Text.Encoding]::UTF8
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, $utf8) | ConvertFrom-Json }

function Get-ActionList($actions, $list) {
    if ($null -eq $actions) { return }
    foreach ($p in $actions.PSObject.Properties) {
        $list.Add($p)
        $n = $p.Value
        if ($n.actions) { Get-ActionList $n.actions $list }
        if ($n.else -and $n.else.actions) { Get-ActionList $n.else.actions $list }
        if ($n.cases) { foreach ($c in $n.cases.PSObject.Properties) { Get-ActionList $c.Value.actions $list } }
        if ($n.default -and $n.default.actions) { Get-ActionList $n.default.actions $list }
    }
}
function Get-Structure([string]$wfPath) {
    $raw = [System.IO.File]::ReadAllText($wfPath, $utf8)
    $wf = $raw | ConvertFrom-Json
    $trig = @()
    foreach ($t in $wf.definition.triggers.PSObject.Properties) {
        $sp = $t.Value.inputs.serviceProviderConfiguration
        $trig += "$($t.Value.type)|$(if ($sp) { $sp.operationId })"
    }
    $list = New-Object System.Collections.Generic.List[object]
    Get-ActionList $wf.definition.actions $list
    $kinds = @(); $names = @(); $edges = @(); $conns = @()
    foreach ($a in $list) {
        $n = $a.Value
        $sp = $n.inputs.serviceProviderConfiguration
        $kinds += "$($n.type)|$(if ($n.kind) { $n.kind })|$(if ($sp) { $sp.operationId })"
        $names += $a.Name
        if ($sp -and $sp.connectionName) { $conns += $sp.connectionName }
        if ($n.runAfter) { foreach ($r in $n.runAfter.PSObject.Properties) { $edges += "$($r.Name)->$($a.Name):$((@($r.Value) | Sort-Object) -join ',')" } }
    }
    foreach ($t in $wf.definition.triggers.PSObject.Properties) { $sp = $t.Value.inputs.serviceProviderConfiguration; if ($sp -and $sp.connectionName) { $conns += $sp.connectionName } }
    $settings = @([regex]::Matches(($raw -replace '\\u0027', "'"), "appsetting\('([^']+)'\)") | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
    return @{ trigger = $trig; actionKinds = $kinds; actionNames = $names; runAfterEdges = $edges; connections = @($conns | Sort-Object -Unique); settings = $settings }
}
# Dice coefficient over multisets
function Get-Dice([string[]]$a, [string[]]$b) {
    $a = @($a | Where-Object { $_ -ne $null }); $b = @($b | Where-Object { $_ -ne $null })
    if ($a.Count -eq 0 -and $b.Count -eq 0) { return 1.0 }
    $cnt = @{}; foreach ($x in $a) { $cnt[$x] = 1 + [int]$cnt[$x] }
    $common = 0
    foreach ($y in $b) { if ($cnt.ContainsKey($y) -and $cnt[$y] -gt 0) { $common++; $cnt[$y]-- } }
    return (2.0 * $common) / ($a.Count + $b.Count)
}
$weights = [ordered]@{ trigger = 15; actionKinds = 30; actionNames = 15; runAfterEdges = 25; connections = 10; settings = 5 }
function Get-JsonNames([string]$path, [string]$prop) {
    if (-not (Test-Path $path)) { return @() }
    $j = Read-Json $path
    if ($prop) { if ($j.$prop) { return @($j.$prop.PSObject.Properties.Name) } else { return @() } }
    return @($j | ForEach-Object { $_.name })
}

$exp = (Resolve-Path $Expected).Path; $act = (Resolve-Path $Actual).Path
$expWf = @(Get-ChildItem $exp -Directory -Filter 'wf-*' | Where-Object { Test-Path (Join-Path $_.FullName 'workflow.json') } | ForEach-Object Name)
$actWf = @(Get-ChildItem $act -Directory -Filter 'wf-*' | Where-Object { Test-Path (Join-Path $_.FullName 'workflow.json') } | ForEach-Object Name)
$result = [ordered]@{ expected = $Expected; actual = $Actual; workflows = @(); missing = @($expWf | Where-Object { $actWf -notcontains $_ }); extra = @($actWf | Where-Object { $expWf -notcontains $_ }) }

$wfScores = @()
foreach ($name in $expWf) {
    if ($actWf -notcontains $name) { $result.workflows += [ordered]@{ name = $name; matchPct = 0; components = @{} ; note = 'missing in actual' }; $wfScores += 0; continue }
    $e = Get-Structure (Join-Path (Join-Path $exp $name) 'workflow.json')
    $a = Get-Structure (Join-Path (Join-Path $act $name) 'workflow.json')
    $comp = [ordered]@{}; $total = 0.0; $wsum = 0
    foreach ($k in $weights.Keys) {
        $s = Get-Dice ([string[]]$e[$k]) ([string[]]$a[$k])
        $comp[$k] = [math]::Round($s * 100, 1)
        $total += $s * $weights[$k]; $wsum += $weights[$k]
    }
    $pct = [math]::Round(100.0 * $total / $wsum, 1)
    $wfScores += $pct
    $diff = [ordered]@{}
    foreach ($k in 'actionNames', 'runAfterEdges') {
        $missingItems = @($e[$k] | Where-Object { $a[$k] -notcontains $_ }); $extraItems = @($a[$k] | Where-Object { $e[$k] -notcontains $_ })
        if ($missingItems.Count -or $extraItems.Count) { $diff[$k] = [ordered]@{ missing = $missingItems; extra = $extraItems } }
    }
    $result.workflows += [ordered]@{ name = $name; matchPct = $pct; components = $comp; differences = $diff }
}
foreach ($name in $result.extra) { $wfScores += 0 }   # unexpected workflows lower the score

# project level
$projDice = [ordered]@{
    workflowFolders = Get-Dice $expWf $actWf
    connectionKeys  = Get-Dice (Get-JsonNames (Join-Path $exp 'connections.json') 'serviceProviderConnections') (Get-JsonNames (Join-Path $act 'connections.json') 'serviceProviderConnections')
    settingNames    = Get-Dice (Get-JsonNames (Join-Path $exp 'Devsettings.json') '') (Get-JsonNames (Join-Path $act 'Devsettings.json') '')
}
$result.project = [ordered]@{}; foreach ($k in $projDice.Keys) { $result.project[$k] = [math]::Round($projDice[$k] * 100, 1) }
$wfAvg = if ($wfScores.Count) { ($wfScores | Measure-Object -Average).Average } else { 100 }
$projAvg = ($projDice.Values | Measure-Object -Average).Average * 100
$overall = [math]::Round(0.7 * $wfAvg + 0.3 * $projAvg, 1)
$result.overallPct = $overall

Write-Host '# Structural match'
Write-Host ''
Write-Host "Expected: $Expected   Actual: $Actual"
Write-Host ''
Write-Host '| Workflow | Match % | trigger | actionKinds | actionNames | runAfter | connections | settings |'
Write-Host '|---|---|---|---|---|---|---|---|'
foreach ($w in $result.workflows) {
    $c = $w.components
    if ($c.Count) { Write-Host "| $($w.name) | $($w.matchPct) | $($c.trigger) | $($c.actionKinds) | $($c.actionNames) | $($c.runAfterEdges) | $($c.connections) | $($c.settings) |" }
    else { Write-Host "| $($w.name) | 0 | - | - | - | - | - | - |" }
}
Write-Host ''
Write-Host "Project: workflowFolders $($result.project.workflowFolders)%, connectionKeys $($result.project.connectionKeys)%, settingNames $($result.project.settingNames)%"
if ($result.missing.Count) { Write-Host "Missing workflows: $($result.missing -join ', ')" }
if ($result.extra.Count) { Write-Host "Extra workflows: $($result.extra -join ', ')" }
Write-Host "Overall: $overall%"
if ($OutFile) { [System.IO.File]::WriteAllText($OutFile, (($result | ConvertTo-Json -Depth 10) + "`n"), (New-Object System.Text.UTF8Encoding $false)) }
if ($Fail -and $overall -lt $MinMatch) { exit 1 }
exit 0

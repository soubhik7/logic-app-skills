<#
.SYNOPSIS
  Skills evaluation harness (B-606). For every golden case under evals/golden it measures how well the skills reproduce the expected
  build and compares the numbers with a stored baseline so regressions are visible.
.DESCRIPTION
  Per case:
    readinessRecallPct / falseQuestionRatePct   tools/eval/Invoke-ReadinessMutations.ps1 (cases with a readiness input)
    generatorTodos                              <TODO:...> placeholders reported by skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1 for the case spec
    validatorErrors                             logicapps-validate on the generated project
    inventedTokens                              strict INVENTED literals (skills/governance-grounding/scripts/Test-LiteralProvenance.ps1, LLD + answers only, spec NOT used as evidence)
    structuralMatchPct                          tools/eval/Compare-WorkflowStructure.ps1 generated vs expected
  Global:
    validatorFixtures                           passed/total of tools/eval/Test-ValidatorFixtures.ps1
    testsPassed                                 not measured (needs workflow unit tests with mocked connectors, B-605)
    extraction                                  not measured (needs an agent run on the LLD)
  Baseline: evals/baseline.json. Lower is better for generatorTodos, validatorErrors, inventedTokens, falseQuestionRatePct; higher is
  better for the rest. -UpdateBaseline stores the current numbers (do it deliberately, after reviewing the diff).
.PARAMETER Case            Evaluate only cases whose id matches this wildcard (default all).
.PARAMETER UpdateBaseline  Write the current results as the new baseline.
.PARAMETER SkipMutations   Skip the (slow) readiness mutation runs.
.PARAMETER Root            Skills repo root (default: parent of this script's folder).
.OUTPUTS  Markdown report on stdout; evals/results/last-run.json. Exit 0 = no regression vs baseline (or no baseline), 1 = regression, 2 = bad input.
.EXAMPLE
  powershell -NoProfile -File tools/eval/Invoke-SkillsEval.ps1
  powershell -NoProfile -File tools/eval/Invoke-SkillsEval.ps1 -UpdateBaseline
#>
param(
    [string]$Case = '*',
    [switch]$UpdateBaseline,
    [switch]$SkipMutations,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
$SkillsRoot = Join-Path $Root 'skills'
$utf8 = New-Object System.Text.UTF8Encoding $false
$shell = (Get-Process -Id $PID).Path
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
$corpus = Join-Path $Root 'evals\golden'
if (-not (Test-Path $corpus)) { Write-Host "ERROR no corpus at $corpus"; exit 2 }
$work = Join-Path ([IO.Path]::GetTempPath()) ('skills-eval-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

$results = [ordered]@{}
try {
    foreach ($dir in (Get-ChildItem $corpus -Directory | Where-Object { $_.Name -like $Case -and $_.Name -notlike '_*' } | Sort-Object Name)) {
        $c = Read-Json (Join-Path $dir.FullName 'case.json')
        $m = [ordered]@{ reviewStatus = $c.reviewStatus }
        # readiness mutations
        if ($c.readinessInput -and -not $SkipMutations) {
            $mf = Join-Path $work "$($c.id)-mut.json"
            $null = & $shell -NoProfile -File (Join-Path $Root 'tools\eval\Invoke-ReadinessMutations.ps1') -Case $dir.FullName -OutFile $mf
            if (Test-Path $mf) { $mr = Read-Json $mf; $m.readinessRecallPct = $mr.questionRecallPct; $m.falseQuestionRatePct = $mr.falseQuestionRatePct }
        }
        # generate from the case spec
        $genOut = Join-Path $work "$($c.id)-gen"
        New-Item -ItemType Directory -Force -Path $genOut | Out-Null
        $gen = @(& $shell -NoProfile -File (Join-Path $Root 'skills\logicapps-workflow-generator\scripts\New-LogicAppFromSpec.ps1') -SpecFile (Join-Path $dir.FullName $c.spec) -OutputRoot $genOut -Root $SkillsRoot)
        $todoLine = $gen | Where-Object { $_ -match 'TODOs:\s*(\d+)' } | Select-Object -First 1
        $m.generatorTodos = if ($todoLine -match 'TODOs:\s*(\d+)') { [int]$Matches[1] } else { $null }
        $proj = Get-ChildItem $genOut -Directory | Select-Object -First 1
        if ($proj) {
            $val = @(& $shell -NoProfile -File (Join-Path $Root 'skills\logicapps-validate\scripts\validate-logicapp.ps1') -Root $proj.FullName)
            $m.validatorErrors = @($val | Where-Object { $_ -like 'ERROR *' }).Count
            $prov = @(& $shell -NoProfile -File (Join-Path $Root 'skills\governance-grounding\scripts\Test-LiteralProvenance.ps1') -Project $proj.FullName -Lld (Join-Path $dir.FullName $c.lld) -Root $SkillsRoot -Strict)
            $m.inventedTokens = @($prov | Where-Object { $_ -match '\| INVENTED \|$' } | Where-Object { $_ -notmatch '^\| action \|' }).Count
            $sf = Join-Path $work "$($c.id)-struct.json"
            $null = & $shell -NoProfile -File (Join-Path $Root 'tools\eval\Compare-WorkflowStructure.ps1') -Expected (Join-Path $dir.FullName $c.expected) -Actual $proj.FullName -OutFile $sf
            if (Test-Path $sf) { $m.structuralMatchPct = (Read-Json $sf).overallPct }
        }
        $results[$c.id] = $m
    }
    $fx = @(& $shell -NoProfile -File (Join-Path $Root 'tools\eval\Test-ValidatorFixtures.ps1'))
    $pass = @($fx | Where-Object { $_ -like 'PASS *' }).Count; $fail = @($fx | Where-Object { $_ -like 'FAIL *' }).Count
    $global = [ordered]@{ validatorFixturesPassed = $pass; validatorFixturesTotal = $pass + $fail; testsPassed = 'not measured'; extraction = 'not measured' }
}
finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }

$run = [ordered]@{ date = (Get-Date).ToString('yyyy-MM-dd'); skillsVersion = (Get-Content (Join-Path $Root 'VERSION') -Raw).Trim(); cases = $results; global = $global }
$hDir = Join-Path $Root 'evals'
New-Item -ItemType Directory -Force -Path (Join-Path $hDir 'results') | Out-Null
[System.IO.File]::WriteAllText((Join-Path $hDir 'results\last-run.json'), (($run | ConvertTo-Json -Depth 8) + "`n"), $utf8)

# compare with baseline
$basePath = Join-Path $hDir 'baseline.json'
$lowerBetter = 'generatorTodos', 'validatorErrors', 'inventedTokens', 'falseQuestionRatePct'
$higherBetter = 'readinessRecallPct', 'structuralMatchPct'
$regressions = New-Object System.Collections.Generic.List[string]
if (Test-Path $basePath) {
    $base = Read-Json $basePath
    foreach ($id in $results.Keys) {
        $bc = $base.cases.$id
        if (-not $bc) { continue }
        foreach ($k in $lowerBetter) { if ($null -ne $results[$id][$k] -and $null -ne $bc.$k -and $results[$id][$k] -gt $bc.$k) { $regressions.Add("$id.$k $($bc.$k) -> $($results[$id][$k])") } }
        foreach ($k in $higherBetter) { if ($null -ne $results[$id][$k] -and $null -ne $bc.$k -and $results[$id][$k] -lt $bc.$k) { $regressions.Add("$id.$k $($bc.$k) -> $($results[$id][$k])") } }
    }
    if ($base.global.validatorFixturesPassed -gt $global.validatorFixturesPassed) { $regressions.Add("validatorFixturesPassed $($base.global.validatorFixturesPassed) -> $($global.validatorFixturesPassed)") }
}
Write-Host '# Skills evaluation'
Write-Host ''
Write-Host "Skills v$($run.skillsVersion), $($run.date)"
Write-Host ''
Write-Host '| Case | Review | Readiness recall % | False-question % | Generator TODOs | Validator errors | Invented tokens | Structural match % |'
Write-Host '|---|---|---|---|---|---|---|---|'
foreach ($id in $results.Keys) {
    $r = $results[$id]
    function V($x) { if ($null -eq $x) { 'n/a' } else { $x } }
    Write-Host "| $id | $($r.reviewStatus) | $(V $r.readinessRecallPct) | $(V $r.falseQuestionRatePct) | $(V $r.generatorTodos) | $(V $r.validatorErrors) | $(V $r.inventedTokens) | $(V $r.structuralMatchPct) |"
}
Write-Host ''
Write-Host "Validator fixtures: $($global.validatorFixturesPassed)/$($global.validatorFixturesTotal). Workflow unit tests: not measured (B-605). Extraction from LLD text: not measured."
if ($UpdateBaseline) {
    [System.IO.File]::WriteAllText($basePath, (($run | ConvertTo-Json -Depth 8) + "`n"), $utf8)
    Write-Host "Baseline updated: $basePath"
    exit 0
}
if (-not (Test-Path $basePath)) { Write-Host 'No baseline yet - run with -UpdateBaseline to store this run.'; exit 0 }
if ($regressions.Count) { Write-Host ''; Write-Host 'REGRESSIONS vs baseline:'; $regressions | ForEach-Object { Write-Host " - $_" }; exit 1 }
Write-Host 'No regression vs baseline.'
exit 0

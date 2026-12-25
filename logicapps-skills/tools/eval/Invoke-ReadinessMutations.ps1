<#
.SYNOPSIS
  LLD mutation test for the readiness gate (B-603). Takes a golden case's readiness input (the per-fact findings extracted from the
  LLD), degrades one FOUND fact at a time (-> MISSING and -> AMBIGUOUS, i.e. "the LLD no longer states this"), runs
  skills/design-lld-readiness/scripts/Test-LldReadiness.ps1 and checks that exactly that fact becomes a question.
.DESCRIPTION
  Measures the deterministic half of the gate (fact catalogue + question generation):
    question recall        = mutated facts that produced a question for that workflow + fact / mutations run
    false-question rate    = new questions on facts that were NOT mutated / all new questions
  A mutation that is not asked about (a miss) and any false question are listed. The extraction half (an agent turning real LLD text
  into findings) is not measured here: to test it, run the agent on a mutated LLD and feed the resulting readiness input to this tool
  with -ExpectedFile mode is future work (B-606 reports extraction as 'not measured').
.PARAMETER Case     Golden case folder (evals/golden/<id>) containing case.json with readinessInput.
.PARAMETER OutFile  Optional JSON result path.
.PARAMETER Max      Limit the number of mutated facts (0 = all).
.PARAMETER Root     Skills repo root (default: parent of this script's folder).
.OUTPUTS  Markdown summary; JSON to -OutFile. Exit 0 = recall 100% and 0 false questions, 1 = misses or false questions, 2 = bad input.
.EXAMPLE
  powershell -NoProfile -File tools/eval/Invoke-ReadinessMutations.ps1 -Case evals/golden/I002659A
#>
param(
    [Parameter(Mandatory = $true)][string]$Case,
    [string]$OutFile = '',
    [int]$Max = 0,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
$utf8 = New-Object System.Text.UTF8Encoding $false
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
if (-not (Test-Path (Join-Path $Case 'case.json'))) { Write-Host "ERROR no case.json in $Case"; exit 2 }
$caseObj = Read-Json (Join-Path $Case 'case.json')
if (-not $caseObj.readinessInput) { Write-Host "SKIP case $($caseObj.id) has no readiness input - mutation test not applicable"; exit 0 }
$inputPath = Join-Path $Case $caseObj.readinessInput
$tool = Join-Path $Root 'skills\design-lld-readiness\scripts\Test-LldReadiness.ps1'
$shell = (Get-Process -Id $PID).Path
$work = Join-Path ([IO.Path]::GetTempPath()) ('readiness-mut-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

function Invoke-Readiness($inputObj, [string]$name) {
    $dir = Join-Path $work $name
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $inFile = Join-Path $dir 'readiness-input.json'
    [System.IO.File]::WriteAllText($inFile, ($inputObj | ConvertTo-Json -Depth 12), $utf8)
    $null = & $shell -NoProfile -File $tool -ReadinessInput $inFile -OutDir (Join-Path $dir 'out') -Root (Join-Path $Root 'skills')
    if ($LASTEXITCODE -eq 2) { throw "Test-LldReadiness.ps1 rejected the input for $name (exit 2)" }
    $q = Read-Json (Join-Path $dir 'out\questions.json')
    return @($q.questions | ForEach-Object { "$($_.workflow)|$($_.factId)" })
}

try {
    $orig = Read-Json $inputPath
    $baseline = Invoke-Readiness $orig 'baseline'
    $foundFacts = @()
    foreach ($w in @($orig.workflows)) { foreach ($f in @($w.findings)) { if ($f.status -eq 'FOUND') { $foundFacts += [pscustomobject]@{ wf = $w.id; fact = $f.factId } } } }
    if ($Max -gt 0) { $foundFacts = @($foundFacts | Select-Object -First $Max) }
    $hits = 0; $runs = 0; $newQ = 0; $falseQ = 0
    $misses = New-Object System.Collections.Generic.List[string]; $falses = New-Object System.Collections.Generic.List[string]
    foreach ($ff in $foundFacts) {
        foreach ($to in 'MISSING', 'AMBIGUOUS') {
            $m = [System.IO.File]::ReadAllText($inputPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            foreach ($w in @($m.workflows)) { if ($w.id -eq $ff.wf) { foreach ($f in @($w.findings)) { if ($f.factId -eq $ff.fact) { $f.status = $to; if ($f.PSObject.Properties.Name -contains 'lldRef') { $f.PSObject.Properties.Remove('lldRef') } } } } }
            $qs = Invoke-Readiness $m "m$runs"
            $runs++
            $key = "$($ff.wf)|$($ff.fact)"
            if ($qs -contains $key) { $hits++ } else { $misses.Add("$key -> $to") }
            $fresh = @($qs | Where-Object { $baseline -notcontains $_ -and $_ -ne $key })
            $newQ += @($qs | Where-Object { $baseline -notcontains $_ }).Count
            $falseQ += $fresh.Count
            foreach ($x in $fresh) { $falses.Add("$x (after mutating $key)") }
        }
    }
    $recall = if ($runs) { [math]::Round(100.0 * $hits / $runs, 1) } else { 100 }
    $fqr = if ($newQ) { [math]::Round(100.0 * $falseQ / $newQ, 1) } else { 0 }
    $res = [ordered]@{ case = $caseObj.id; baselineQuestions = $baseline.Count; mutations = $runs; hits = $hits; questionRecallPct = $recall; newQuestions = $newQ; falseQuestions = $falseQ; falseQuestionRatePct = $fqr; misses = @($misses); falseQuestionList = @($falses) }
    Write-Host "# Readiness mutation test - $($caseObj.id)"
    Write-Host ''
    Write-Host "Baseline open questions: $($baseline.Count). Mutations run: $runs ($($foundFacts.Count) FOUND facts x MISSING/AMBIGUOUS)."
    Write-Host "Question recall: $recall% ($hits/$runs). False-question rate: $fqr% ($falseQ/$newQ new questions)."
    foreach ($x in $misses) { Write-Host "MISS  $x" }
    foreach ($x in $falses) { Write-Host "FALSE $x" }
    if ($OutFile) { [System.IO.File]::WriteAllText($OutFile, (($res | ConvertTo-Json -Depth 6) + "`n"), $utf8) }
    if ($misses.Count -or $falseQ) { exit 1 }
    exit 0
}
finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }

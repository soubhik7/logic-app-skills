<#
.SYNOPSIS
  Calibration gate for the outer judge (decision D8, rule JDG-06). The judge's scores count only after it agrees with
  human labels on at least 90% of criteria. This script compares judge verdicts on the labelled calibration cases with the
  human labels, and writes (or checks) evals/judges/calibration/result.json.
.DESCRIPTION
  Calibration set: evals/judges/calibration/cases/<id>/ = input/lld.md, acceptance.json, artifacts/ (the build to judge, a
  good or a bad one) and labels.json (the human labels; the judge never sees it):
    { "schemaVersion": 1, "id": "<id>", "labelledBy": "<person>", "labelledOn": "yyyy-mm-dd",
      "criteria": [ { "id": "ACC-01", "pass": true, "note": "..." } ] }
  The judge runner grades each case (tools/learn/Invoke-OuterJudge.ps1 -Mode Prepare -Calibration) and writes one verdict
  JSON per blinded packet. A criterion agrees when the judge answered it with the same pass value; a missing criterion, an
  invalid verdict or needs-human counts as a disagreement.
  calibrated = pass_agreement >= 0.9 AND fail_agreement >= 0.9 (a judge that passes everything must not calibrate),
  on a set with enough cases (>= -MinCases, both good and bad), enough labelled criteria (>= -MinCriteria, each label value
  >= -MinPerLabel) and a named human labeller on every case.
  result.json also stores a hash of everything the scores depend on (judge agent, rubric references, verdict schema, the
  calibration set). Change any of them and the result is stale: Invoke-OuterJudge refuses to count scores until this
  script has run again.
.PARAMETER Verdicts       Folder with the judge's verdict JSON per packet (<blind label>.json).
.PARAMETER BlindMap       blind-map.json written by Invoke-OuterJudge -Mode Prepare -Calibration (blind label -> calibration case).
.PARAMETER JudgeModel     Model id of the judge that produced the verdicts (recorded; later runs must use the same one).
.PARAMETER JudgeFamily    Model family of the judge (e.g. openai, anthropic, google).
.PARAMETER BuilderFamily  Model family of the builder agent; must differ from JudgeFamily.
.PARAMETER Write          Store the outcome in evals/judges/calibration/result.json (also when it did not pass).
.PARAMETER Check          Do not compute: report whether the stored result.json is valid for -JudgeModel and the current inputs.
.PARAMETER Root           Central repo root (default: two levels above this script).
.OUTPUTS  Markdown report on stdout. Exit 0 = calibrated, 1 = not calibrated, 2 = bad input, 3 = -Check: scores would not count.
.EXAMPLE
  pwsh -NoProfile -File tools/learn/Test-JudgeCalibration.ps1 -Verdicts out/cal-verdicts -BlindMap out/cal-packets/blind-map.json -JudgeModel <id> -JudgeFamily openai -BuilderFamily anthropic -Write
  pwsh -NoProfile -File tools/learn/Test-JudgeCalibration.ps1 -Check -JudgeModel <id>
#>
param(
    [string]$Verdicts = '',
    [string]$BlindMap = '',
    [string]$JudgeModel = '',
    [string]$JudgeFamily = '',
    [string]$BuilderFamily = '',
    [switch]$Write,
    [switch]$Check,
    [int]$MinCases = 4,
    [int]$MinCriteria = 20,
    [int]$MinPerLabel = 5,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'OuterLoopLib.ps1')
$Root = Get-CentralRoot $Root
$calDir = Join-Path $Root 'evals/judges/calibration'
$resultPath = Join-Path $calDir 'result.json'

if ($Check) {
    $st = Get-CalibrationState $Root $JudgeModel
    Write-Host "Calibration: $(if ($st.ok) { 'OK' } else { 'NOT valid' }) - $($st.reason)"
    if ($st.pass_agreement -ne $null) { Write-Host "pass_agreement $($st.pass_agreement), judge model '$($st.judgeModel)', $($st.date)" }
    if ($st.ok) { exit 0 } else { exit 3 }
}

if (-not $Verdicts -or -not (Test-Path $Verdicts)) { Write-Host 'ERROR -Verdicts folder is required'; exit 2 }
if (-not $BlindMap -or -not (Test-Path $BlindMap)) { Write-Host 'ERROR -BlindMap is required (blind-map.json from Invoke-OuterJudge -Mode Prepare -Calibration)'; exit 2 }
if (-not $JudgeModel -or -not $JudgeFamily -or -not $BuilderFamily) { Write-Host 'ERROR -JudgeModel, -JudgeFamily and -BuilderFamily are required'; exit 2 }
if ($JudgeFamily -eq $BuilderFamily) { Write-Host "ERROR judge and builder are both '$JudgeFamily'; the outer judge must be a different model family (JDG-06)"; exit 2 }
$casesDir = Join-Path $calDir 'cases'
if (-not (Test-Path $casesDir)) { Write-Host "ERROR no calibration set at $casesDir (see evals/judges/calibration/README.md)"; exit 2 }

$map = Read-Json $BlindMap
$labelToCase = @{}
foreach ($p in $map.items.PSObject.Properties) { $labelToCase[[string]$p.Value.case] = $p.Name }

$problems = New-Object System.Collections.Generic.List[string]
$disagree = New-Object System.Collections.Generic.List[object]
$total = 0; $agree = 0; $failTotal = 0; $failAgree = 0; $passTotal = 0; $cases = 0; $goodCases = 0; $badCases = 0
foreach ($dir in (Get-ChildItem $casesDir -Directory | Sort-Object Name)) {
    $lp = Join-Path $dir.FullName 'labels.json'
    if (-not (Test-Path $lp)) { $problems.Add("$($dir.Name): labels.json missing"); continue }
    $labels = Read-Json $lp
    if (-not "$($labels.labelledBy)".Trim()) { $problems.Add("$($dir.Name): labelledBy is empty - the labels must come from a named person"); continue }
    $crit = @($labels.criteria)
    if (-not $crit.Count) { $problems.Add("$($dir.Name): no labelled criteria"); continue }
    $cases++
    $hasFail = @($crit | Where-Object { $_.pass -eq $false }).Count -gt 0
    if ($hasFail) { $badCases++ } else { $goodCases++ }

    $verdict = $null; $why = ''
    if (-not $labelToCase.ContainsKey($dir.Name)) { $why = 'not in blind-map (packet was not prepared)' }
    else {
        $vp = Join-Path $Verdicts "$($labelToCase[$dir.Name]).json"
        if (-not (Test-Path $vp)) { $why = 'no verdict file' }
        else {
            try { $verdict = Read-Json $vp } catch { $why = 'verdict is not valid JSON' }
            if ($verdict) {
                $shape = @(Test-VerdictShape $verdict)
                if ($shape.Count) { $why = 'invalid verdict: ' + ($shape[0]); $verdict = $null }
                elseif ($verdict.verdict -eq 'needs-human') { $why = 'verdict is needs-human'; $verdict = $null }
            }
        }
    }
    foreach ($c in $crit) {
        $total++
        if ($c.pass -eq $true) { $passTotal++ } else { $failTotal++ }
        $j = $null
        if ($verdict) { $j = @($verdict.criteria) | Where-Object { [string]$_.id -eq [string]$c.id } | Select-Object -First 1 }
        $ok = $j -and ($j.pass -eq $c.pass)
        if ($ok) { $agree++; if ($c.pass -eq $false) { $failAgree++ } }
        else {
            $got = if ($j) { "$($j.pass)" } elseif ($why) { $why } else { 'criterion not answered' }
            $disagree.Add([ordered]@{ case = $dir.Name; criterion = [string]$c.id; label = $c.pass; judge = $got })
        }
    }
}
if ($problems.Count) { $problems | ForEach-Object { Write-Host "ERROR $_" }; exit 2 }

$passAgreement = if ($total) { [math]::Round($agree / $total, 4) } else { 0 }
$failAgreement = if ($failTotal) { [math]::Round($failAgree / $failTotal, 4) } else { 0 }
$setProblems = New-Object System.Collections.Generic.List[string]
if ($cases -lt $MinCases) { $setProblems.Add("only $cases labelled case(s), need $MinCases") }
if (-not $goodCases -or -not $badCases) { $setProblems.Add('the set needs at least one good build (all criteria pass) and one bad build (some criterion fails)') }
if ($total -lt $MinCriteria) { $setProblems.Add("only $total labelled criteria, need $MinCriteria") }
if ($passTotal -lt $MinPerLabel -or $failTotal -lt $MinPerLabel) { $setProblems.Add("need at least $MinPerLabel criteria labelled pass and $MinPerLabel labelled fail (have $passTotal / $failTotal)") }
$calibrated = ($setProblems.Count -eq 0) -and ($passAgreement -ge $script:MinAgreement) -and ($failAgreement -ge $script:MinAgreement)

$skillsVersion = Get-SkillsVersion $Root
$inputsSha = Get-JudgeInputsSha $Root
$result = [ordered]@{
    schemaVersion = 1
    date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
    calibrated = $calibrated
    pass_agreement = $passAgreement
    fail_agreement = $failAgreement
    criteria = $total; cases = $cases
    judgeModel = $JudgeModel; judgeFamily = $JudgeFamily; builderFamily = $BuilderFamily
    skillsVersion = $skillsVersion
    inputsSha = $inputsSha
    setProblems = @($setProblems)
    disagreements = $disagree.ToArray()
}
Write-Host '# Judge calibration'
Write-Host ''
Write-Host "Judge model ``$JudgeModel`` ($JudgeFamily), builder family $BuilderFamily. $cases case(s), $total labelled criteria ($passTotal pass / $failTotal fail)."
Write-Host "pass_agreement $passAgreement, fail_agreement $failAgreement (both must be >= $($script:MinAgreement))."
foreach ($s in $setProblems) { Write-Host "- set problem: $s" }
foreach ($d in $disagree) { Write-Host "- disagreement $($d.case)/$($d.criterion): human $($d.label), judge $($d.judge)" }
Write-Host "Result: $(if ($calibrated) { 'CALIBRATED' } else { 'NOT CALIBRATED - the judge scores do not count' })"
if ($Write) { Write-Json $resultPath $result; Write-Host "Stored $resultPath" }
if ($calibrated) { exit 0 } else { exit 1 }

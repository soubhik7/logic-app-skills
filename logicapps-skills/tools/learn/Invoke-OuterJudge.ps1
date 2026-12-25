<#
.SYNOPSIS
  Outer-loop judge runner (step 8, decision D8). Two modes around a judge model that this script never calls itself:
    Prepare  builds blinded packets (LLD, criteria, build artifacts) for the judge runner,
    Grade    checks the verdict JSON the judge wrote, applies the calibration gate and records a run.
.DESCRIPTION
  Why the model call is outside: which model, key and endpoint to use is a CI decision (outer-judge.agent.md must run on a
  reasoning-tier model from another family than the builder). The workflow .github/workflows/outer-loop.yml runs the agent
  once per packet and saves its JSON answer as <Verdicts>/<blind label>.json.

  Prepare -Source golden       Packets for evals/golden/<id>: the build is generated from the case spec with the CURRENT skills
                               (as Invoke-SkillsEval does), or taken from <BuildsRoot>/<id>/ (a real agent build of that case).
  Prepare -Source builds       Sampled real builds: <BuildsRoot>/<id>/{input/lld.md, acceptance.json (optional), artifacts/}.
  Prepare -Source calibration  The human-labelled set evals/judges/calibration/cases (labels.json is never copied to a packet).
  Every packet gets an opaque label. The label -> case/skills-version map is written to <Out>/blind-map.json, outside the
  packets folder: the judge is blind to which run had which skill version and to whether a calibration build is good or bad.
  Packet = lld.md, criteria.json (product rows from acceptance.json + the applicable NFR ids of skill quality-judging), artifacts/.

  Grade   Counts verdicts only when the judge is calibrated (Test-JudgeCalibration.ps1: pass_agreement >= 0.9 on the current
          judge inputs, same judge model, different model family than the builder). Otherwise the run is stored as
          counted=false and exits 3: nothing from it may feed clustering. The judge's own overall verdict is ignored; it is
          recomputed per case. A criterion outside criteria.json is dropped, and a failed one whose attribution is not an
          existing <skill>/<rule-id> or 'gap' is stored as 'gap'. Evidence text is model output: it is masked (secrets,
          personal data), cut to 300 characters and only ever stored as data.
          evals/regressions/*.json (written by New-SkillChangeProposal.ps1) are checked too: once an owner sets "guarding": true
          after the fix merged, that criterion failing again fails the run (exit 1).
.PARAMETER Mode           Prepare | Grade
.PARAMETER Source         golden (default) | builds | calibration (Prepare only)
.PARAMETER Case           Wildcard on case / build ids (default all).
.PARAMETER BuildsRoot     See above.
.PARAMETER Out            Run folder (default evals/results/outer/<RunId>; git-ignored).
.PARAMETER RunId          Default yyyyMMddTHHmmZ.
.PARAMETER Verdicts       Grade: folder with <label>.json verdicts.
.PARAMETER JudgeModel     Grade: model id of the judge; must equal the calibrated one.
.PARAMETER Root           Central repo root.
.OUTPUTS  Prepare: packet folder + blind-map.json. Grade: <Out>/run.json and a Markdown report on stdout.
          Exit 0 ok, 1 guarding regression failed, 2 bad input, 3 judge not calibrated (run not counted).
.EXAMPLE
  pwsh -NoProfile -File tools/learn/Invoke-OuterJudge.ps1 -Mode Prepare -Out out/run1
  pwsh -NoProfile -File tools/learn/Invoke-OuterJudge.ps1 -Mode Grade -Out out/run1 -Verdicts out/run1/verdicts -JudgeModel <id>
#>
param(
    [Parameter(Mandatory = $true)][ValidateSet('Prepare', 'Grade')][string]$Mode,
    [ValidateSet('golden', 'builds', 'calibration')][string]$Source = 'golden',
    [string]$Case = '*',
    [string]$BuildsRoot = '',
    [string]$Out = '',
    [string]$RunId = '',
    [string]$Verdicts = '',
    [string]$JudgeModel = '',
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'OuterLoopLib.ps1')
$Root = Get-CentralRoot $Root
if (-not $RunId) { $RunId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmZ') }
if ($RunId -notmatch '^[A-Za-z0-9._-]+$') { Write-Host "ERROR bad run id '$RunId'"; exit 2 }
if (-not $Out) { $Out = Join-Path $Root "evals/results/outer/$RunId" }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$shell = (Get-Process -Id $PID).Path

function Get-NfrIds {
    $p = Join-Path $Root 'skills/quality-judging/references/nfr-catalogue.md'
    if (-not (Test-Path $p)) { return @() }
    return @([System.IO.File]::ReadAllLines($p) | ForEach-Object { if ($_ -match '^\|\s*((?:REL|SEC|PERF|OBS|COST)-\d+)\s*\|') { $Matches[1] } })
}

# ============================================================================================ Prepare
if ($Mode -eq 'Prepare') {
    $packets = Join-Path $Out 'packets'
    New-Item -ItemType Directory -Force -Path $packets | Out-Null
    $nfr = Get-NfrIds
    $map = [ordered]@{}
    $version = Get-SkillsVersion $Root
    $work = Join-Path ([IO.Path]::GetTempPath()) ('outer-judge-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    $count = 0
    try {
        $units = New-Object System.Collections.Generic.List[object]
        if ($Source -eq 'golden') {
            $corpus = Join-Path $Root 'evals/golden'
            if (-not (Test-Path $corpus)) { Write-Host "ERROR no corpus at $corpus"; exit 2 }
            foreach ($dir in (Get-ChildItem $corpus -Directory | Where-Object { $_.Name -like $Case -and $_.Name -notlike '_*' } | Sort-Object Name)) {
                $c = Read-Json (Join-Path $dir.FullName 'case.json')
                $art = $null
                if ($BuildsRoot -and (Test-Path (Join-Path $BuildsRoot $c.id))) { $art = (Resolve-Path (Join-Path $BuildsRoot $c.id)).Path }
                else {
                    $genOut = Join-Path $work "$($c.id)-gen"
                    New-Item -ItemType Directory -Force -Path $genOut | Out-Null
                    $null = & $shell -NoProfile -File (Join-Path $Root 'skills/logicapps-workflow-generator/scripts/New-LogicAppFromSpec.ps1') -SpecFile (Join-Path $dir.FullName $c.spec) -OutputRoot $genOut -Root (Join-Path $Root 'skills')
                    $gp = Get-ChildItem $genOut -Directory | Select-Object -First 1
                    if (-not $gp) { Write-Host "ERROR generator produced no project for case $($c.id)"; exit 2 }
                    $art = $gp.FullName
                }
                $acc = Join-Path $dir.FullName 'acceptance.json'
                $units.Add([pscustomobject]@{ id = [string]$c.id; lld = (Join-Path $dir.FullName $c.lld); acceptance = $(if (Test-Path $acc) { Read-Json $acc } else { $null }); artifacts = $art; reviewStatus = [string]$c.reviewStatus })
            }
        }
        else {
            $base = if ($Source -eq 'calibration') { Join-Path $Root 'evals/judges/calibration/cases' } else { $BuildsRoot }
            if (-not $base -or -not (Test-Path $base)) { Write-Host "ERROR no builds folder ($(if ($Source -eq 'builds') { '-BuildsRoot is required' } else { $base }))"; exit 2 }
            foreach ($dir in (Get-ChildItem $base -Directory | Where-Object { $_.Name -like $Case } | Sort-Object Name)) {
                $acc = Join-Path $dir.FullName 'acceptance.json'
                $units.Add([pscustomobject]@{ id = $dir.Name; lld = (Join-Path $dir.FullName 'input/lld.md'); acceptance = $(if (Test-Path $acc) { Read-Json $acc } else { $null }); artifacts = (Join-Path $dir.FullName 'artifacts'); reviewStatus = $(if ($Source -eq 'calibration') { 'calibration' } else { 'sampled' }) })
            }
        }
        foreach ($u in $units) {
            if (-not (Test-Path $u.lld)) { Write-Host "ERROR $($u.id): LLD not found ($($u.lld))"; exit 2 }
            if (-not (Test-Path $u.artifacts)) { Write-Host "ERROR $($u.id): artifacts folder not found ($($u.artifacts))"; exit 2 }
            $label = 'P-' + (Get-TextSha ([guid]::NewGuid().ToString())).Substring(0, 10)
            $pd = Join-Path $packets $label
            New-Item -ItemType Directory -Force -Path (Join-Path $pd 'artifacts') | Out-Null
            Copy-Item $u.lld (Join-Path $pd 'lld.md') -Force
            Copy-Item (Join-Path $u.artifacts '*') (Join-Path $pd 'artifacts') -Recurse -Force
            $rows = if ($u.acceptance) { @($u.acceptance.requirements) } else { @() }
            $product = @($rows | ForEach-Object { [ordered]@{ id = [string]$_.id; lldRef = [string]$_.lldRef; requirement = [string]$_.requirement; expected = [string]$_.expected } })
            Write-Json (Join-Path $pd 'criteria.json') ([ordered]@{ product = $product; nfr = @($nfr) })
            $map[$label] = [ordered]@{ case = $u.id; source = $Source; reviewStatus = $u.reviewStatus; productCriteria = @($product | ForEach-Object { $_.id }); skillsVersion = $version }
            $count++
        }
    }
    finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
    Write-Json (Join-Path $Out 'blind-map.json') ([ordered]@{ schemaVersion = 1; runId = $RunId; source = $Source; skillsVersion = $version; items = $map })
    Write-Host "Prepared $count packet(s) in $packets (run $RunId, source $Source)."
    Write-Host "Judge runner: give each packet to agent outer-judge and save its JSON answer as <verdicts>/<label>.json. Keep $Out/blind-map.json away from the judge."
    exit 0
}

# ============================================================================================ Grade
if (-not $Verdicts -or -not (Test-Path $Verdicts)) { Write-Host 'ERROR -Verdicts folder is required'; exit 2 }
$mapPath = Join-Path $Out 'blind-map.json'
if (-not (Test-Path $mapPath)) { Write-Host "ERROR $mapPath missing (run -Mode Prepare with the same -Out)"; exit 2 }
$bm = Read-Json $mapPath
if ($bm.source -eq 'calibration') { Write-Host 'ERROR calibration verdicts are graded by Test-JudgeCalibration.ps1'; exit 2 }
$RunId = [string]$bm.runId
$calib = Get-CalibrationState $Root $JudgeModel
$index = Get-SkillRuleIndex $Root
$nfrIds = Get-NfrIds
$cases = New-Object System.Collections.Generic.List[object]
$failures = New-Object System.Collections.Generic.List[object]
$invalid = New-Object System.Collections.Generic.List[string]

if ($calib.ok) {
    foreach ($p in $bm.items.PSObject.Properties) {
        $label = $p.Name; $m = $p.Value
        $vp = Join-Path $Verdicts "$label.json"
        $entry = [ordered]@{ case = [string]$m.case; source = [string]$m.source; reviewStatus = [string]$m.reviewStatus; verdict = 'needs-human'; passed = 0; failed = 0; unanswered = @(); dropped = @() }
        if (-not (Test-Path $vp)) { $entry.note = 'no verdict file'; $cases.Add($entry); continue }
        $v = $null
        try { $v = Read-Json $vp } catch { $entry.note = 'verdict is not valid JSON'; $cases.Add($entry); continue }
        $shape = @(Test-VerdictShape $v 'outer')
        # a missing attribution on one failed criterion must not void the whole verdict: it is repaired to 'gap' below
        $fatal = @($shape | Where-Object { $_ -notmatch 'failed but has no attribution' })
        if ($fatal.Count) { $entry.note = 'invalid verdict: ' + ($fatal -join '; '); $invalid.Add("$($m.case): $($entry.note)"); $cases.Add($entry); continue }
        $allowed = @($m.productCriteria) + $nfrIds
        $answered = @{}
        foreach ($c in @($v.criteria)) {
            $id = [string]$c.id
            if ($allowed -notcontains $id) { $entry.dropped += $id; continue }
            $answered[$id] = $true
            if ($c.pass -eq $true) { $entry.passed++; continue }
            $entry.failed++
            $attr = Resolve-Attribution ([string]$c.attribution) $index
            $failures.Add([ordered]@{
                run = $RunId; build = [string]$m.case; source = [string]$m.source; reviewStatus = [string]$m.reviewStatus
                criterion = $id; kind = $(if ($m.productCriteria -contains $id) { 'product' } else { 'nfr' })
                check = [string]$c.check; evidence = (ConvertTo-SafeEvidence ([string]$c.evidence))
                attribution = $(if ($attr.kind -eq 'rule') { "$($attr.skill)/$($attr.rule)" } else { 'gap' })
                attributionClaimed = $(if ($attr.kind -eq 'invalid') { (ConvertTo-SafeEvidence $attr.raw) } else { $null })
                skillsVersion = [string]$m.skillsVersion
            })
        }
        $entry.unanswered = @($m.productCriteria | Where-Object { -not $answered.ContainsKey([string]$_) })
        $entry.verdict = if ($entry.failed) { 'fail' } elseif ($entry.unanswered.Count -or -not $entry.passed) { 'needs-human' } else { 'pass' }
        $cases.Add($entry)
    }
}

# regression guards written by New-SkillChangeProposal.ps1
$regs = New-Object System.Collections.Generic.List[object]
$regDir = Join-Path $Root 'evals/regressions'
$guardFail = $false
if ($calib.ok -and (Test-Path $regDir)) {
    foreach ($f in (Get-ChildItem $regDir -Filter '*.json' | Sort-Object Name)) {
        $r = Read-Json $f.FullName
        $hit = @($failures | Where-Object { $_.build -eq [string]$r.case -and @($r.criteria) -contains $_.criterion })
        $judged = @($cases | Where-Object { $_.case -eq [string]$r.case -and $_.verdict -ne 'needs-human' }).Count -gt 0
        $state = if (-not $judged) { 'not judged' } elseif ($hit.Count) { 'fails' } else { 'passes' }
        if ($r.guarding -eq $true -and $state -eq 'fails') { $guardFail = $true }
        $regs.Add([ordered]@{ sp = [string]$r.sp; case = [string]$r.case; criteria = @($r.criteria); guarding = [bool]$r.guarding; state = $state })
    }
}

$run = [ordered]@{
    schemaVersion = 1; runId = $RunId; date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
    counted = [bool]$calib.ok; calibration = $calib.reason; judgeModel = $JudgeModel; skillsVersion = [string]$bm.skillsVersion
    cases = $cases.ToArray(); failures = $failures.ToArray(); regressions = $regs.ToArray()
}
Write-Json (Join-Path $Out 'run.json') $run

Write-Host "# Outer judge run $RunId"
Write-Host ''
Write-Host "Skills v$($bm.skillsVersion). Judge model: $(if ($JudgeModel) { $JudgeModel } else { '(none given)' }). Calibration: $($calib.reason)."
if (-not $calib.ok) {
    Write-Host ''
    Write-Host 'NOT COUNTED: the judge is not calibrated for this run. No score from it may be used (JDG-06). Run Test-JudgeCalibration.ps1, or fix the cause above.'
    exit 3
}
Write-Host ''
Write-Host '| Case | Review | Verdict | Passed | Failed | Not answered | Dropped |'
Write-Host '|---|---|---|---|---|---|---|'
foreach ($c in $cases) { Write-Host "| $($c.case) | $($c.reviewStatus) | $($c.verdict) | $($c.passed) | $($c.failed) | $(@($c.unanswered).Count) | $(@($c.dropped).Count) |" }
foreach ($i in $invalid) { Write-Host "- invalid: $i" }
Write-Host ''
Write-Host "Failed criteria: $($failures.Count) ($(@($failures | Where-Object { $_.reviewStatus -ne 'baseline-unreviewed' }).Count) on reviewed or sampled builds; unreviewed golden cases are a no-regression check only)."
foreach ($f in $failures) { Write-Host "- $($f.build) $($f.criterion) -> $($f.attribution)" }
foreach ($r in $regs) { Write-Host "- regression $($r.sp) ($($r.case) $($r.criteria -join ',')): $($r.state)$(if ($r.guarding) { ' [guarding]' })" }
if ($guardFail) { Write-Host 'REGRESSION: a guarded failure is back.'; exit 1 }
exit 0

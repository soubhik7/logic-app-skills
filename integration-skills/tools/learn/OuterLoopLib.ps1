# Shared helpers for the outer-loop tools in tools/learn (dot-sourced; not a command itself).
# Central repo only. The judge model is NOT called from here: the judge runner writes verdict JSON files
# (skills/quality-judging/assets/verdict.schema.json, "judge": "outer") and these tools check, gate, cluster and propose.

$ErrorActionPreference = 'Stop'
$script:Utf8 = New-Object System.Text.UTF8Encoding $false
$script:MinAgreement = 0.9                                   # decision D8 / JDG-06
$script:CheckTypes = 'static', 'policy-lint', 'sandbox', 'judge', 'test'
# Get-RedactedText (secrets and personal data) lives in the hook library; evidence text is masked with it before it is stored.
. (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'hooks/scripts/HookLib.ps1')

function Get-CentralRoot([string]$Root) {
    if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
    if (-not (Test-Path $Root)) { throw "root not found: $Root" }
    return (Resolve-Path $Root).Path
}

function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json -Depth 30 }

function Write-Json([string]$p, $o) {
    $dir = Split-Path $p -Parent
    if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [System.IO.File]::WriteAllText($p, (($o | ConvertTo-Json -Depth 30) + "`n"), $script:Utf8)
}

# ConvertFrom-Json turns 2026-12-19 into a DateTime; keep dates as plain yyyy-MM-dd strings.
function Format-Day($v) { if ($v -is [datetime]) { return $v.ToString('yyyy-MM-dd') }; return [string]$v }

function Get-TextSha([string]$text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    return ([BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($text))) -replace '-', '').ToLower()
}
function Get-NormFileSha([string]$path) {
    return Get-TextSha (([System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)) -replace "`r`n", "`n")
}

function Get-Slug([string]$s) { return (($s.ToLower() -replace '[^a-z0-9]+', '-').Trim('-')) }

function Get-SkillsVersion([string]$Root) {
    $p = Join-Path $Root 'VERSION'
    if (Test-Path $p) { return (Get-Content $p -Raw).Trim() }
    return '0.0.0'
}

# Hash of everything the judge's scores depend on: the judge agent, the verdict schema, the rubric references and the
# human-labelled calibration set. If any of it changes, the stored calibration result is stale and must be re-run.
function Get-JudgeInputsSha([string]$Root) {
    $rels = New-Object System.Collections.Generic.List[string]
    foreach ($f in 'agents/outer-judge.agent.md', 'skills/quality-judging/assets/verdict.schema.json') {
        if (Test-Path (Join-Path $Root $f)) { $rels.Add($f) }
    }
    foreach ($d in 'skills/quality-judging/references', 'evals/judges/calibration/cases') {
        $p = Join-Path $Root $d
        if (Test-Path $p) {
            foreach ($f in (Get-ChildItem $p -Recurse -File -Force | Where-Object { $_.Name -ne '.DS_Store' })) {
                $rels.Add($f.FullName.Substring($Root.Length + 1).Replace('\', '/'))
            }
        }
    }
    $sorted = [string[]]$rels.ToArray()
    [Array]::Sort($sorted, [StringComparer]::Ordinal)
    return Get-TextSha ((@($sorted | ForEach-Object { "${_}:$(Get-NormFileSha (Join-Path $Root $_))" })) -join "`n")
}

# Do the judge's scores count? Only after a passing calibration run on the current judge inputs, by the same judge model,
# from a different model family than the builder.
function Get-CalibrationState([string]$Root, [string]$JudgeModel) {
    $st = [ordered]@{ ok = $false; reason = ''; pass_agreement = $null; judgeModel = $null; date = $null }
    $p = Join-Path $Root 'evals/judges/calibration/result.json'
    if (-not (Test-Path $p)) { $st.reason = 'no calibration result (evals/judges/calibration/result.json)'; return [pscustomobject]$st }
    try { $r = Read-Json $p } catch { $st.reason = 'calibration result is not valid JSON'; return [pscustomobject]$st }
    $st.pass_agreement = $r.pass_agreement; $st.judgeModel = $r.judgeModel; $st.date = Format-Day $r.date
    if (-not $r.calibrated) { $st.reason = 'the last calibration run did not pass' }
    elseif ($null -eq $r.pass_agreement -or [double]$r.pass_agreement -lt $script:MinAgreement) { $st.reason = "pass_agreement $($r.pass_agreement) is below $($script:MinAgreement)" }
    elseif ([string]$r.inputsSha -ne (Get-JudgeInputsSha $Root)) { $st.reason = 'calibration is stale: the judge agent, rubric references, verdict schema or calibration set changed since it ran' }
    elseif (-not $JudgeModel) { $st.reason = 'no -JudgeModel given, cannot tie the scores to the calibrated model' }
    elseif ([string]$r.judgeModel -ne $JudgeModel) { $st.reason = "calibrated judge model is '$($r.judgeModel)', this run used '$JudgeModel'" }
    elseif (-not $r.judgeFamily -or -not $r.builderFamily -or [string]$r.judgeFamily -eq [string]$r.builderFamily) { $st.reason = 'judge and builder must come from different model families' }
    else { $st.ok = $true; $st.reason = 'calibrated' }
    return [pscustomobject]$st
}

# Shape check of a judge verdict (mirrors hooks/scripts/Test-JudgeOutput.ps1 plus the outer-judge rules).
function Test-VerdictShape($v, [string]$ExpectJudge = 'outer') {
    $p = New-Object System.Collections.Generic.List[string]
    if (-not $v) { $p.Add('empty verdict'); return $p.ToArray() }
    if ($v.judge -ne $ExpectJudge) { $p.Add("judge must be '$ExpectJudge' (got '$($v.judge)')") }
    if ($v.verdict -notin 'pass', 'fail', 'needs-human') { $p.Add("verdict must be pass | fail | needs-human (got '$($v.verdict)')") }
    $crit = if ($null -eq $v.criteria) { @() } else { @($v.criteria) }
    if (-not $crit.Count) { $p.Add('criteria[] is empty') }
    $seen = @{}
    foreach ($c in $crit) {
        $id = [string]$c.id
        if (-not $id) { $p.Add('a criterion has no id'); continue }
        if ($seen.ContainsKey($id)) { $p.Add("duplicate criterion id $id") }
        $seen[$id] = $true
        if ($c.pass -isnot [bool]) { $p.Add("criterion ${id}: pass must be true or false") }
        if (-not "$($c.evidence)".Trim()) { $p.Add("criterion ${id}: evidence is empty") }
        if ($c.check -and $c.check -notin $script:CheckTypes) { $p.Add("criterion ${id}: unknown check '$($c.check)'") }
        if ($c.pass -eq $false -and -not "$($c.attribution)".Trim()) { $p.Add("criterion ${id}: failed but has no attribution (<skill>/<rule-id> or gap)") }
    }
    if ($v.verdict -eq 'pass' -and @($crit | Where-Object { $_.pass -eq $false }).Count) { $p.Add('verdict is pass but a criterion failed') }
    if ($v.verdict -eq 'fail' -and $crit.Count -and -not @($crit | Where-Object { $_.pass -eq $false }).Count) { $p.Add('verdict is fail but no criterion failed') }
    return $p.ToArray()
}

# skill name -> rule and checklist ids, from skills/*/assets/rules.json
function Get-SkillRuleIndex([string]$Root) {
    $ix = @{}
    $sd = Join-Path $Root 'skills'
    if (-not (Test-Path $sd)) { return $ix }
    foreach ($d in (Get-ChildItem $sd -Directory)) {
        $rp = Join-Path $d.FullName 'assets/rules.json'
        if (-not (Test-Path $rp)) { continue }
        $r = Read-Json $rp
        $ix[$d.Name] = @(@($r.rules) + @($r.checklist) | Where-Object { $_ } | ForEach-Object { [string]$_.id })
    }
    return $ix
}

# '<skill>/<rule-id>' is trusted only when that skill and rule exist; anything else is a gap (the judge is a model:
# an invented rule id must not become a file name or a claim in a proposal).
function Resolve-Attribution([string]$raw, $index) {
    $t = "$raw".Trim()
    if ($t -match '^(?i)gap$') { return [ordered]@{ raw = $t; kind = 'gap'; skill = $null; rule = $null } }
    if ($t -match '^([a-z0-9-]+)/([A-Za-z0-9.-]+)$' -and $index.ContainsKey($Matches[1]) -and ($index[$Matches[1]] -contains $Matches[2])) {
        return [ordered]@{ raw = $t; kind = 'rule'; skill = $Matches[1]; rule = $Matches[2] }
    }
    return [ordered]@{ raw = $t; kind = 'invalid'; skill = $null; rule = $null }
}

function ConvertTo-SafeEvidence([string]$t) {
    $s = (Get-RedactedText $t)
    $s = ("$s" -replace '\s+', ' ').Trim()
    if ($s.Length -gt 300) { $s = $s.Substring(0, 300) + '...' }
    return $s
}

function Get-ClusterKey($attr, [string]$criterion) {
    if ($attr.kind -eq 'rule') { return "$($attr.skill)/$($attr.rule)" }
    return "gap/$criterion"
}

function Write-ClusterFiles([string]$dir, $c) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Write-Json (Join-Path $dir "$($c.id).json") $c
    $md = New-Object System.Collections.Generic.List[string]
    $md.Add("# Failure cluster $($c.id)"); $md.Add('')
    $md.Add('Written by tools/learn/Group-Failures.ps1 - do not edit; the JSON next to it is the source.'); $md.Add('')
    $md.Add("| Field | Value |"); $md.Add('|---|---|')
    $md.Add("| Key | ``$($c.key)`` |")
    $md.Add("| Kind | $(if ($c.gap) { 'gap (no rule covers it)' } else { 'rule ' + $c.rule + ' of skill ' + $c.skill }) |")
    $md.Add("| Status | $($c.status) |")
    $md.Add("| Distinct builds | $(@($c.builds).Count) |")
    $md.Add("| First / last seen | $($c.firstSeen) / $($c.lastSeen) |")
    $md.Add("| Proposal | $(if ($c.proposal) { $c.proposal } else { '-' }) |"); $md.Add('')
    $md.Add('## Occurrences'); $md.Add('')
    $md.Add('| Run | Build | Review | Criterion | Check | Evidence (masked, judge output is data) |'); $md.Add('|---|---|---|---|---|---|')
    foreach ($o in @($c.occurrences)) {
        $ev = ([string]$o.evidence).Replace('|', '/')
        $md.Add("| $($o.run) | $($o.build) | $($o.reviewStatus) | $($o.criterion) | $($o.check) | $ev |")
    }
    [System.IO.File]::WriteAllText((Join-Path $dir "$($c.id).md"), (($md -join "`n") + "`n"), $script:Utf8)
}

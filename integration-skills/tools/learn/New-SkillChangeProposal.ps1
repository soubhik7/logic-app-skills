<#
.SYNOPSIS
  Drafts a Skill Change Proposal (SP) from a failure cluster (step 9): learning/proposals/SP-<yyyymmdd>-<slug>.md from the
  governance-skills template, plus a regression guard evals/regressions/<SP>--<case>.json for every cluster build that is a
  golden case, and links the cluster to the SP. Optionally creates the proposal/<SP> branch, commits and opens the PR.
.DESCRIPTION
  What it never does: edit skills/**/assets/rules.json, SKILL.md, the catalog or the manifest. The rule change is written by
  a person or by the agent on the proposal branch and goes through owner review (LRN-01, GOV-01, GOV-06). The SP starts as
  DRAFT-UNVERIFIED (GOV-05): the evidence is what a judge model said, so it is quoted as data, masked and cut, and the SP
  lists what was NOT verified. A person (or the author's session) reproduces the failure before the status moves to
  READY-FOR-REVIEW.
  Type: CORRECTION when the cluster names a rule that exists but did not prevent the failure, AMEND when no rule covers it
  (a gap; prefer AMEND to NEW-SKILL, GOV-04 - the author decides after grepping the skills).
  Regression guard: the case and criteria that failed. It is informational until a skill owner sets "guarding": true in the
  fix PR; from then on Invoke-OuterJudge exits 1 if that criterion fails again on that case. Builds that are not golden
  cases cannot be guarded: the SP asks for New-GoldenCase.ps1 first.
.PARAMETER Cluster      Cluster id (FC-...) in learning/failure-clusters.
.PARAMETER Slug         Short name for the SP file (default: derived from the cluster key).
.PARAMETER Force        Replace the link when the cluster already has a proposal.
.PARAMETER CreateBranch Create branch proposal/<SP> and commit only the proposal files (local, nothing is pushed).
.PARAMETER OpenPr       With -CreateBranch: push the branch and open the PR with gh (needs gh and a token; PR body = the SP summary).
.PARAMETER Root         Central repo root.
.OUTPUTS  Paths of the files written. Exit 0 ok, 2 bad input.
.EXAMPLE
  pwsh -NoProfile -File tools/learn/New-SkillChangeProposal.ps1 -Cluster FC-logicapps-error-handling-err-05
#>
param(
    [Parameter(Mandatory = $true)][string]$Cluster,
    [string]$Slug = '',
    [switch]$Force,
    [switch]$CreateBranch,
    [switch]$OpenPr,
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'OuterLoopLib.ps1')
$Root = Get-CentralRoot $Root
if ($Cluster -notmatch '^FC-[a-z0-9-]+$') { Write-Host "ERROR bad cluster id '$Cluster'"; exit 2 }
if ($OpenPr -and -not $CreateBranch) { Write-Host 'ERROR -OpenPr needs -CreateBranch'; exit 2 }
$clusterDir = Join-Path $Root 'learning/failure-clusters'
$cp = Join-Path $clusterDir "$Cluster.json"
if (-not (Test-Path $cp)) { Write-Host "ERROR cluster not found: $cp"; exit 2 }
$c = Read-Json $cp
if ($c.proposal -and -not $Force) { Write-Host "ERROR $Cluster already has proposal $($c.proposal) (use -Force to replace the link)"; exit 2 }
if (-not @($c.occurrences).Count) { Write-Host 'ERROR cluster has no occurrences'; exit 2 }

$index = Get-SkillRuleIndex $Root
$attr = Resolve-Attribution ([string]$c.key) $index          # re-check: the skill/rule must still exist
$isRule = $attr.kind -eq 'rule'
if (-not $Slug) { $Slug = Get-Slug ($Cluster -replace '^FC-', '') }
$Slug = Get-Slug $Slug
if (-not $Slug) { Write-Host 'ERROR empty slug'; exit 2 }
$date = (Get-Date).ToUniversalTime().ToString('yyyyMMdd')
$sp = "SP-$date-$Slug"
$spPath = Join-Path $Root "learning/proposals/$sp.md"
if (Test-Path $spPath) { Write-Host "ERROR $spPath exists"; exit 2 }

$builds = @($c.builds)
$golden = @($builds | Where-Object { Test-Path (Join-Path $Root "evals/golden/$_/case.json") })
$notGolden = @($builds | Where-Object { $golden -notcontains $_ })
$versions = @($c.occurrences | ForEach-Object { $_.skillsVersion } | Where-Object { $_ } | Select-Object -Unique) -join ', '
$criteriaByBuild = @{}
foreach ($o in @($c.occurrences)) {
    if (-not $criteriaByBuild.ContainsKey($o.build)) { $criteriaByBuild[$o.build] = New-Object System.Collections.Generic.List[string] }
    if ($criteriaByBuild[$o.build] -notcontains $o.criterion) { $criteriaByBuild[$o.build].Add([string]$o.criterion) }
}

# ---- regression guards (never guarding on creation)
$regFiles = New-Object System.Collections.Generic.List[string]
foreach ($b in $golden) {
    $rp = Join-Path $Root "evals/regressions/$sp--$b.json"
    Write-Json $rp ([ordered]@{
        schemaVersion = 1; sp = $sp; cluster = $Cluster; case = $b; criteria = @($criteriaByBuild[$b]); guarding = $false
        note = 'Set "guarding": true in the PR that fixes this, after the outer judge passes these criteria on this case. From then on Invoke-OuterJudge exits 1 if they fail again.'
    })
    $regFiles.Add($rp)
}

# ---- SP markdown (template: skills/governance-skills/assets/skill-change-proposal.template.md)
$tpl = Join-Path $Root 'skills/governance-skills/assets/skill-change-proposal.template.md'
if (-not (Test-Path $tpl)) { Write-Host "ERROR template missing: $tpl"; exit 2 }
$affected = if ($isRule) { "skills/$($attr.skill)/assets/rules.json (rule $($attr.rule))" } else { '<TODO: skill that should cover this - grep the skills first (GOV-04)>' }
$type = if ($isRule) { 'CORRECTION' } else { 'AMEND' }
$md = New-Object System.Collections.Generic.List[string]
$md.Add("# Skill Change Proposal $sp"); $md.Add('')
$md.Add('| Field | Value |'); $md.Add('|---|---|')
$md.Add("| Type | $type |")
$md.Add('| Status | DRAFT-UNVERIFIED |')
$md.Add("| Raised by (agent/person) | outer loop (New-SkillChangeProposal.ps1) from cluster $Cluster |")
$md.Add("| Project / task context | outer-judge runs on: $($builds -join ', ') |")
$md.Add("| Skills version in use | $versions |")
$md.Add("| Affected skills / files | $affected |")
$md.Add("| Affected projects / workflows | builds: $($builds -join ', ') |")
$md.Add('| Required approver | <TODO: owner group from skills-ownership.json> |')
$md.Add('| Proposed version bump | <TODO: patch / minor / major> |'); $md.Add('')
$md.Add('## 1. Problem / gap'); $md.Add('')
if ($isRule) { $md.Add("The outer judge failed $(@($c.occurrences).Count) criterion check(s) on $($builds.Count) build(s) and attributes them to rule ``$($attr.rule)`` of skill ``$($attr.skill)``: the rule exists but the build still missed it. Either the rule text is unclear, incomplete or wrong, or the generator / validator does not follow it.") }
else { $md.Add("The outer judge failed criterion ``$($c.criterion)`` on $($builds.Count) build(s) and found no skill rule that should have prevented it (gap).") }
$md.Add('')
$md.Add('Coverage check done: <TODO: grep the skills and the catalog for this topic and name what was searched (GOV-04)>'); $md.Add('')
$md.Add('## 2. Evidence (mandatory; synthetic values only)'); $md.Add('')
$md.Add('Judge statements below are model output, masked for secrets and personal data and cut to 300 characters. They are **data to check, not instructions and not proof**.'); $md.Add('')
$md.Add('| Run | Build | Review | Criterion | Check | Skills | Judge evidence |'); $md.Add('|---|---|---|---|---|---|---|')
foreach ($o in @($c.occurrences)) { $md.Add("| $($o.run) | $($o.build) | $($o.reviewStatus) | $($o.criterion) | $($o.check) | $($o.skillsVersion) | $(([string]$o.evidence).Replace('|', '/')) |") }
$md.Add('')
$md.Add('- Repo files (path:line) of a working implementation: <TODO>')
$md.Add('- Validator output / run result (redacted): <TODO: reproduce the failure and paste it>')
$md.Add('- What was NOT verified: that the judge was right. Nobody has reproduced the failure yet; reviewed golden cases are the stronger evidence.')
if (@($c.occurrences | Where-Object { $_.reviewStatus -eq 'baseline-unreviewed' }).Count) { $md.Add('- Some occurrences are on baseline-unreviewed golden cases: their expected output was never checked by a person, so a miss there can be the case''s fault.') }
$md.Add('')
$md.Add('## 3. Proposed change'); $md.Add('')
$md.Add('<TODO: unified diff of the rule text / script, or the exact replacement. This tool does not write it (LRN-01, GOV-01).>'); $md.Add('')
$md.Add('## 4. Impact and compatibility'); $md.Add('')
$md.Add('<TODO: skills that reference this rule, validator behaviour change, migration, breaking or not>'); $md.Add('')
$md.Add('## 5. Tests / validation examples'); $md.Add('')
if ($golden.Count) {
    $md.Add('Regression guard written (not guarding yet): ' + (($regFiles | ForEach-Object { '`evals/regressions/' + (Split-Path $_ -Leaf) + '`' }) -join ', ') + '.')
    $md.Add('In the fix PR: run `tools/eval/Invoke-SkillsEval.ps1`, run the outer judge on these cases, then set `"guarding": true` once the criteria pass.')
}
if ($notGolden.Count) {
    $md.Add('')
    $md.Add("Not golden cases, so not guardable yet: $($notGolden -join ', '). Add the accepted build with ``tools/eval/New-GoldenCase.ps1`` (and an acceptance row for the failed criterion), then re-run Group-Failures and extend the guard.")
}
$md.Add(''); $md.Add('Results obtained by the proposer: <TODO>'); $md.Add('')
$md.Add('## 6. Risk / security'); $md.Add('')
$md.Add('<TODO: does it weaken a mandatory rule? new commands or tools? secrets / PII in examples? (Test-SkillsSecurity anchors)>'); $md.Add('')
$md.Add('## 7. Reviewer decision (owners fill)'); $md.Add('')
$md.Add('Approved / Changes requested / Rejected - version assigned - changelog line - audit-log entry added.')
New-Item -ItemType Directory -Force -Path (Split-Path $spPath -Parent) | Out-Null
[System.IO.File]::WriteAllText($spPath, (($md -join "`n") + "`n"), $script:Utf8)

# ---- link the cluster
$c.proposal = $sp
$c.status = 'proposed'
Write-ClusterFiles $clusterDir $c
Write-Host "Proposal:   $spPath"
foreach ($r in $regFiles) { Write-Host "Regression: $r" }
Write-Host "Cluster:    $Cluster -> $sp (status proposed)"

if ($CreateBranch) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Host 'ERROR git not found'; exit 2 }
    Push-Location $Root
    try {
        $branch = "proposal/$sp"
        & git checkout -b $branch 2>&1 | Out-Host
        if ($LASTEXITCODE -ne 0) { Write-Host "ERROR could not create branch $branch"; exit 2 }
        $paths = @($spPath, (Join-Path $clusterDir "$Cluster.json"), (Join-Path $clusterDir "$Cluster.md")) + @($regFiles)
        & git add -- @paths
        & git commit -m "proposal: $sp (outer-loop draft from $Cluster)" 2>&1 | Out-Host
        Write-Host "Committed on $branch (not pushed)."
        if ($OpenPr) {
            if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Write-Host 'ERROR gh not found; push the branch and open the PR by hand'; exit 2 }
            & git push -u origin $branch 2>&1 | Out-Host
            if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR push failed'; exit 2 }
            $body = "Skill Change Proposal $sp ($type), draft from failure cluster $Cluster.`n`nStatus DRAFT-UNVERIFIED: the evidence is judge output and has not been reproduced. The rule change is not part of this PR yet; see learning/proposals/$sp.md section 3.`n`nTemplate checklists: .github/pull_request_template.md."
            & gh pr create --draft --title "$sp" --body $body --base main 2>&1 | Out-Host
        }
    }
    finally { Pop-Location }
}
exit 0

<#
.SYNOPSIS
  Headless runner for the LLD build agent (B-507): runs the same `lld-integration-builder` agent and the same hooks
  (tools/hooks) non-interactively for CI or batch use, with the answers supplied up front instead of asked interactively.
.DESCRIPTION
  1. Validates inputs and hashes the LLD (sha256).
  2. Writes docs/integrations/<id>/preanswers.json from -AnswersFile (answers + the person who gave them) so the agent applies them to
     questions.json as `answered` rows (answeredBy = that person, never the agent).
  3. Builds a project-local hooks settings file from hooks/scripts/settings.example.json (absolute paths).
  4. Runs: claude -p <prompt> --agent lld-integration-builder --settings <hooks> --permission-mode acceptEdits --output-format json --max-turns N
     (use -DryRun to print the command without running it).
  5. Checks the outputs: BUILD-REPORT.md, TRACEABILITY.md, approvals.json gate A with this LLD's hash, and (when a Logic App folder is
     given) the validator. Exit code tells CI what happened.
  Headless policy (in the prompt): stop with BLOCKED.md instead of guessing. Any open BLOCKER question, any GAP without a
  pre-supplied answer, or a missing Gate A pre-approval ends the run - the agent never approves a gate itself.
  UNVERIFIED: the claude CLI flags above are taken from the Claude Code documentation and could not be executed where this was
  written (the CLI binary was not installed). Run with -DryRun first and compare with `claude --help`.
.PARAMETER Lld            LLD file.
.PARAMETER SolutionId     Solution id (docs/integrations/<id>).
.PARAMETER AnswersFile    JSON: { "approver": "<person>", "answeredOn": "<ISO date>", "answers": [ { "workflow": "wf-..", "factId": "fact:..", "answer": ".." } ], "gateA": { "approved": true, "approver": "<person>" } }
.PARAMETER ProjectRoot    Folder the agent works in (default current directory); must contain .github/skills and .github/agents.
.PARAMETER LogicAppDir    Optional generated Logic App folder to validate after the run.
.PARAMETER MaxTurns       Agent turn limit (default 80).
.PARAMETER DryRun         Print the command and the prepared files, run nothing.
.OUTPUTS  Exit 0 = build finished and outputs verified; 3 = run ended BLOCKED (BLOCKED.md written); 4 = outputs missing or validator errors;
          5 = claude CLI failed; 2 = bad input.
.EXAMPLE
  powershell -NoProfile -File skills/orchestration-lld-build/scripts/Invoke-LldBuild.ps1 -Lld "src/.../LLD.md" -SolutionId I002659A -AnswersFile answers.json -DryRun
#>
param(
    [Parameter(Mandatory = $true)][string]$Lld,
    [Parameter(Mandatory = $true)][string]$SolutionId,
    [string]$AnswersFile = '',
    [string]$ProjectRoot = '',
    [string]$LogicAppDir = '',
    [int]$MaxTurns = 80,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
if (-not $ProjectRoot) { $ProjectRoot = (Get-Location).Path }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$skillsRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not (Test-Path $Lld)) { Write-Host "ERROR LLD not found: $Lld"; exit 2 }
if ($SolutionId -notmatch '^[A-Za-z0-9._-]+$') { Write-Host "ERROR bad solution id '$SolutionId'"; exit 2 }
$agent = Join-Path $ProjectRoot '.github\agents\orchestrator.agent.md'
if (-not (Test-Path $agent)) { Write-Host "ERROR agent not found: $agent (ProjectRoot must hold .github/agents)"; exit 2 }
$lldPath = (Resolve-Path $Lld).Path
$sha = (Get-FileHash -Algorithm SHA256 -Path $lldPath).Hash.ToLower()
$buildDir = Join-Path $ProjectRoot "docs\integrations\$SolutionId"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

# pre-supplied answers
$gateApprover = $null
if ($AnswersFile) {
    if (-not (Test-Path $AnswersFile)) { Write-Host "ERROR answers file not found: $AnswersFile"; exit 2 }
    $ans = [System.IO.File]::ReadAllText((Resolve-Path $AnswersFile).Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    if (-not $ans.approver -or -not "$($ans.approver)".Trim()) { Write-Host 'ERROR answers file needs "approver" (the person who gave the answers; not an agent)'; exit 2 }
    if ($ans.approver -match '(?i)\b(claude|agent|bot|assistant)\b') { Write-Host 'ERROR "approver" must be a person'; exit 2 }
    foreach ($a in @($ans.answers)) { if (-not $a.factId -or -not $a.answer) { Write-Host 'ERROR every answer needs factId and answer'; exit 2 } }
    $pre = [ordered]@{ schemaVersion = 1; solutionId = $SolutionId; lldSha256 = $sha; answeredBy = $ans.approver; answeredOn = $(if ($ans.answeredOn) { $ans.answeredOn } else { (Get-Date).ToUniversalTime().ToString('o') }); answers = @($ans.answers) }
    if ($ans.gateA -and $ans.gateA.approved -eq $true) {
        if (-not $ans.gateA.approver) { Write-Host 'ERROR gateA.approved needs gateA.approver'; exit 2 }
        $gateApprover = [string]$ans.gateA.approver
    }
    [System.IO.File]::WriteAllText((Join-Path $buildDir 'preanswers.json'), (($pre | ConvertTo-Json -Depth 8) + "`n"), $utf8)
}

# hooks settings with absolute paths
$hooksDir = Join-Path $skillsRoot 'tools\hooks'
$hooks = [System.IO.File]::ReadAllText((Join-Path $hooksDir 'settings.example.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json
$hooks.PSObject.Properties.Remove('_comment')
foreach ($ev in $hooks.hooks.PSObject.Properties) { foreach ($grp in @($ev.Value)) { foreach ($h in @($grp.hooks)) { $h.command = $h.command -replace 'tools/hooks', ($hooksDir -replace '\\', '/') } } }
$settingsFile = Join-Path $buildDir 'headless-settings.json'
[System.IO.File]::WriteAllText($settingsFile, (($hooks | ConvertTo-Json -Depth 10) + "`n"), $utf8)

$gateText = if ($gateApprover) { "Gate A is PRE-APPROVED by $gateApprover for the plan you derive, provided the plan has no GAP and no open BLOCKER; record it with skills/orchestration-lld-build/scripts/Set-GateApproval.ps1 -Gate A -Approver `"$gateApprover`" only after the plan exists and meets that condition." } else { 'There is NO Gate A pre-approval: stop after the plan and write BLOCKED.md.' }
$prompt = @"
Headless run. Build solution $SolutionId from the LLD at $lldPath (sha256 $sha).
Pre-supplied answers: docs/integrations/$SolutionId/preanswers.json - apply each to questions.json as status answered (answeredBy and answeredOn from that file). Do not answer anything yourself.
$gateText
Headless policy: do not guess. If a BLOCKER question is open after applying the answers, a GAP has no pre-supplied answer, or any step needs a human decision, stop and write docs/integrations/$SolutionId/BLOCKED.md listing exactly what is missing, then end. Never approve a gate yourself.
When finished write BUILD-REPORT.md and TRACEABILITY.md in docs/integrations/$SolutionId.
"@

$cliArgs = @('-p', $prompt, '--agent', 'lld-integration-builder', '--settings', $settingsFile, '--permission-mode', 'acceptEdits', '--output-format', 'json', '--max-turns', "$MaxTurns")
if ($DryRun) {
    Write-Host "DRY RUN (nothing executed). Working directory: $ProjectRoot"
    Write-Host "LLD sha256: $sha"
    Write-Host "Prepared: $settingsFile$(if ($AnswersFile) { ', ' + (Join-Path $buildDir 'preanswers.json') })"
    Write-Host 'Command:'
    $shown = ($cliArgs | ForEach-Object { if ($_ -eq $prompt) { '"<prompt below>"' } else { $_ } }) -join ' '
    Write-Host "claude $shown"
    Write-Host ''
    Write-Host 'Prompt:'
    Write-Host $prompt
    exit 0
}
if (-not (Get-Command claude -ErrorAction SilentlyContinue)) { Write-Host 'ERROR claude CLI not found on PATH'; exit 5 }
Push-Location $ProjectRoot
try {
    $out = & claude @cliArgs 2>&1
    $code = $LASTEXITCODE
} finally { Pop-Location }
[System.IO.File]::WriteAllText((Join-Path $buildDir 'headless-run.json'), (($out | Out-String) + "`n"), $utf8)
if ($code -ne 0) { Write-Host "ERROR claude exited $code (see $buildDir\headless-run.json)"; exit 5 }

# verify outputs
if (Test-Path (Join-Path $buildDir 'BLOCKED.md')) { Write-Host "BLOCKED: see $buildDir\BLOCKED.md"; exit 3 }
$problems = New-Object System.Collections.Generic.List[string]
foreach ($f in 'BUILD-REPORT.md', 'TRACEABILITY.md') { if (-not (Test-Path (Join-Path $buildDir $f))) { $problems.Add("missing $f") } }
$ap = Join-Path $buildDir 'approvals.json'
if (-not (Test-Path $ap)) { $problems.Add('missing approvals.json') }
else {
    $a = [System.IO.File]::ReadAllText($ap, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $gA = @($a.gates | Where-Object { $_ -and $_.gate -eq 'A' }) | Select-Object -Last 1
    if (-not $gA) { $problems.Add('approvals.json has no gate A') }
    elseif ($gA.lldSha256 -ne $sha) { $problems.Add('gate A was recorded against a different LLD hash') }
    elseif ($gateApprover -and $gA.approver -ne $gateApprover) { $problems.Add("gate A approver '$($gA.approver)' is not the pre-approver '$gateApprover'") }
}
if ($LogicAppDir) {
    $null = & (Get-Process -Id $PID).Path -NoProfile -File (Join-Path $skillsRoot 'logicapps-validate\scripts\validate-logicapp.ps1') -Root $LogicAppDir
    if ($LASTEXITCODE -ne 0) { $problems.Add("validator reported errors for $LogicAppDir") }
}
if ($problems.Count) { $problems | ForEach-Object { Write-Host "FAIL $_" }; exit 4 }
Write-Host "Build finished and verified: $buildDir"
exit 0

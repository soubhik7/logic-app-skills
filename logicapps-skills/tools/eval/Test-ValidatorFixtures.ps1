<#
.SYNOPSIS
  Regression suite for logicapps-validate/scripts/validate-logicapp.ps1 (central CI gate).
  Each tests/validator/cases/<case>/ folder is a minimal Logic App project (wf-*/workflow.json, optional connections.json
  and Artifacts/) plus case.json with the settings to generate and the findings the validator must report.
  Proves that the anti-hallucination and safety checks fire (unknown action types, undeclared references, hard-coded
  endpoints/credentials, plain-text secrets, Catch wiring) and that a clean project passes with no findings.
  Workflow files are copied byte-for-byte (never re-serialised) because the validator also checks the raw text.
  Exit 1 if any case does not behave as expected. Never changes system settings or the execution policy.
.PARAMETER Root   Central repo root (default: parent of this script's folder).
.PARAMETER Case   Run only cases whose folder name matches this wildcard.
.PARAMETER Keep   Keep the generated projects (path printed) so the validator can be re-run by hand.
.EXAMPLE
  powershell -NoProfile -File tools/eval/Test-ValidatorFixtures.ps1
  powershell -NoProfile -File tools/eval/Test-ValidatorFixtures.ps1 -Case '04-*' -Keep

case.json:
  description   what the case proves
  settings      [ { name, value } ] written to all five <Env>settings.json files
  settingsOverrides  { "QAsettings": [ ... ] } replaces the list for that environment (parity tests)
  specFile      optional workflow-spec file inside the case folder, passed as -Spec (traceability check)
  expect        { exitCode, errorCount?, warningCount?, errors: [substring], warnings: [substring] }
#>
param(
    [string]$Root = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent),
    [string]$Case = '*',
    [switch]$Keep
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path
$validator = Join-Path $Root 'skills\logicapps-validate\scripts\validate-logicapp.ps1'
$casesDir = Join-Path $Root 'tests\validator\cases'
if (-not (Test-Path $validator)) { Write-Host "ERROR validator not found: $validator"; exit 1 }
if (-not (Test-Path $casesDir)) { Write-Host "ERROR no cases folder: $casesDir"; exit 1 }
$shell = (Get-Process -Id $PID).Path   # same edition as the caller (Windows PowerShell or pwsh)
$envFiles = 'Devsettings', 'QAsettings', 'Stagesettings', 'Prodsettings', 'DRsettings'
$utf8 = New-Object System.Text.UTF8Encoding $false
$work = Join-Path ([IO.Path]::GetTempPath()) ('validator-fixtures-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

$failed = 0; $ran = 0
try {
    foreach ($dir in (Get-ChildItem $casesDir -Directory | Where-Object { $_.Name -like $Case } | Sort-Object Name)) {
        $ran++
        $problems = New-Object System.Collections.Generic.List[string]
        $spec = Get-Content (Join-Path $dir.FullName 'case.json') -Raw | ConvertFrom-Json

        # materialise the project: copy fixture files as-is, then generate host.json and the five settings files
        $proj = Join-Path $work $dir.Name
        Copy-Item $dir.FullName $proj -Recurse
        Remove-Item (Join-Path $proj 'case.json')
        if (-not (Test-Path (Join-Path $proj 'host.json'))) { [IO.File]::WriteAllText((Join-Path $proj 'host.json'), '{ "version": "2.0" }', $utf8) }
        foreach ($f in $envFiles) {
            $list = @($spec.settings)
            if ($spec.settingsOverrides -and $null -ne $spec.settingsOverrides.$f) { $list = @($spec.settingsOverrides.$f) }
            [IO.File]::WriteAllText((Join-Path $proj "$f.json"), (ConvertTo-Json -InputObject $list -Depth 10), $utf8)
        }

        $vArgs = @()
        if ($spec.specFile) { $vArgs = @('-Spec', (Join-Path $proj $spec.specFile)) }   # B-409 traceability
        $out = @(& $shell -NoProfile -File $validator -Root $proj @vArgs)
        $code = $LASTEXITCODE
        $errs = @($out | Where-Object { $_ -like 'ERROR *' })
        $warns = @($out | Where-Object { $_ -like 'WARN *' })

        $x = $spec.expect
        if ($code -ne [int]$x.exitCode) { $problems.Add("exit code $code, expected $($x.exitCode)") }
        if ($null -ne $x.errorCount -and $errs.Count -ne [int]$x.errorCount) { $problems.Add("$($errs.Count) error(s), expected $($x.errorCount)") }
        if ($null -ne $x.warningCount -and $warns.Count -ne [int]$x.warningCount) { $problems.Add("$($warns.Count) warning(s), expected $($x.warningCount)") }
        foreach ($s in @($x.errors)) { if ($s -and -not ($errs | Where-Object { $_.Contains($s) })) { $problems.Add("missing ERROR containing: $s") } }
        foreach ($s in @($x.warnings)) { if ($s -and -not ($warns | Where-Object { $_.Contains($s) })) { $problems.Add("missing WARN containing: $s") } }

        if ($problems.Count) {
            $failed++
            Write-Host "FAIL $($dir.Name) - $($spec.description)" -ForegroundColor Red
            $problems | ForEach-Object { Write-Host "     $_" -ForegroundColor Red }
            Write-Host '     validator output:'
            $out | ForEach-Object { Write-Host "       $_" }
        } else {
            Write-Host "PASS $($dir.Name) ($($errs.Count) error(s), $($warns.Count) warning(s) as expected)" -ForegroundColor Green
        }
    }
}
finally {
    if ($Keep) { Write-Host "Generated projects kept in $work" }
    elseif (Test-Path $work) { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}

if ($ran -eq 0) { Write-Host "ERROR no cases matched '$Case'"; exit 1 }
if ($failed) { Write-Host "`nValidator fixtures FAILED ($failed of $ran)"; exit 1 }
Write-Host "`nValidator fixtures OK ($ran cases)" -ForegroundColor Green; exit 0

<#
.SYNOPSIS
  Per-skill evals (activation, product, NFR) - wrapper around skill_evals.py (same folder) so results are identical
  on every machine and in CI. Uplift and stability reuse the product cases (see any skills/<name>/evals/README.md).
.PARAMETER Command   check | activation | grade | tools | selftest
.EXAMPLE
  pwsh -NoProfile -File tools/eval/Invoke-SkillEvals.ps1 check
  pwsh -NoProfile -File tools/eval/Invoke-SkillEvals.ps1 activation --compare evals/baseline-activation.json
  pwsh -NoProfile -File tools/eval/Invoke-SkillEvals.ps1 grade --skill logicapps-triggers --case P01 --candidate C:\runs\triggers-P01
  pwsh -NoProfile -File tools/eval/Invoke-SkillEvals.ps1 tools --skill logicapps-validate
#>
param([Parameter(Mandatory, Position = 0)][ValidateSet('check', 'activation', 'grade', 'tools', 'selftest')][string]$Command,
      [Parameter(ValueFromRemainingArguments)][string[]]$Rest)
$py = Get-Command python3 -ErrorAction SilentlyContinue; if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
if (-not $py) { Write-Host 'ERROR python 3 is required (python3 or python on PATH)'; exit 2 }
& $py.Source (Join-Path $PSScriptRoot 'skill_evals.py') $Command @Rest
exit $LASTEXITCODE

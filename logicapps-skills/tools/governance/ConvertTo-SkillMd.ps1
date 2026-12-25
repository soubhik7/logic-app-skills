<#
.SYNOPSIS
  Renders skills/<name>/SKILL.md and references/*.md from skills/<name>/assets/rules.json (the source of truth).
  Wrapper around convert_skill_md.py (same folder) so the render is identical on every machine and in CI.
.PARAMETER Skill  One skill name (default: all).
.PARAMETER Check  Do not write; exit 1 when a committed file differs from a fresh render (used by Test-SkillsLint.ps1).
.EXAMPLE
  pwsh -NoProfile -File tools/governance/ConvertTo-SkillMd.ps1
  pwsh -NoProfile -File tools/governance/ConvertTo-SkillMd.ps1 -Skill logicapps-triggers -Check
#>
param([string]$Skill = '', [switch]$Check)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$py = Get-Command python3 -ErrorAction SilentlyContinue; if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
if (-not $py) { Write-Host 'ERROR python 3 is required (python3 or python on PATH)'; exit 2 }
$a = @((Join-Path $PSScriptRoot 'convert_skill_md.py'), (Join-Path $root 'skills'))
if ($Skill) { $a += @('--skill', $Skill) }
if ($Check) { $a += '--check' }
& $py.Source @a
exit $LASTEXITCODE

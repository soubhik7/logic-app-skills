<#
.SYNOPSIS
  Central-repo entry point for the decision reconciliation job. The implementation is synced to projects with skill
  governance-decision-log (skills/governance-decision-log/scripts/Invoke-DecisionReconciliation.ps1); this wrapper runs it
  against a project checkout or a golden case.
.EXAMPLE
  pwsh -NoProfile -File tools/reconcile/Invoke-DecisionReconciliation.ps1 -RepoRoot ../my-integration-project
#>
param([string]$RepoRoot = '', [string]$Integration = '', [switch]$Fast, [int]$MaxProposedDays = 5, [switch]$NoReport)
$impl = Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'skills/governance-decision-log/scripts/Invoke-DecisionReconciliation.ps1'
& $impl @PSBoundParameters
exit $LASTEXITCODE

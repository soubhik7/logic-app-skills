<#
.SYNOPSIS
  Gate sign-off recording (B-506). Appends one gate approval (approver, date, LLD sha256, artifacts approved) to
  docs/integrations/<id>/approvals.json under "gates" (orchestration-lld-build/assets/spec/approvals.schema.json).
  The LLD sha256 is computed from the LLD file so a later LLD change is detectable; existing approvals and gate rows are preserved.
.PARAMETER ApprovalsDir  Folder holding approvals.json (docs/integrations/<id>).
.PARAMETER Gate          Gate id: 0 (readiness), A, B, or a later gate id.
.PARAMETER LldPath       The LLD file that was approved against (hashed with SHA-256).
.PARAMETER Approver      Name/role of the person approving (not an agent).
.PARAMETER Artifacts     Artifact ids approved at this gate (e.g. logic-app, apim-api).
.PARAMETER SolutionId    Required when approvals.json does not exist yet.
.PARAMETER ApprovedOn    ISO 8601; default now (UTC).
.OUTPUTS  Exit 0 = recorded. Exit 2 = bad input (missing LLD, empty approver, open BLOCKER-free check not applicable).
.EXAMPLE
  powershell -NoProfile -File skills/orchestration-lld-build/scripts/Set-GateApproval.ps1 -ApprovalsDir docs/integrations/I002659A -Gate A -LldPath docs/lld/I002659A.md -Approver "Jane Doe" -Artifacts logic-app,apim-api -SolutionId I002659A
#>
param(
    [Parameter(Mandatory = $true)][string]$ApprovalsDir,
    [Parameter(Mandatory = $true)][string]$Gate,
    [Parameter(Mandatory = $true)][string]$LldPath,
    [Parameter(Mandatory = $true)][string]$Approver,
    [string[]]$Artifacts = @(),
    [string]$SolutionId = '',
    [string]$ApprovedOn = ''
)
$ErrorActionPreference = 'Stop'
function To-Json($o) { return (($o | ConvertTo-Json -Depth 12) -replace '\u003c', '<' -replace '\u003e', '>' -replace '\u0027', "'" -replace '\u0026', '&') }
if (-not (Test-Path $LldPath)) { Write-Host "ERROR LLD file not found: $LldPath"; exit 2 }
if (-not $Approver.Trim()) { Write-Host 'ERROR -Approver is required (a person, not an agent)'; exit 2 }
if ($Gate -notmatch '^(0|[A-Z]|[0-9]+)$') { Write-Host "ERROR bad gate id '$Gate' (use 0, A, B, ...)"; exit 2 }
if (-not $ApprovedOn) { $ApprovedOn = (Get-Date).ToUniversalTime().ToString('o') }
$Artifacts = @($Artifacts | ForEach-Object { $_ -split "," } | Where-Object { $_ })
$sha = (Get-FileHash -Algorithm SHA256 -Path $LldPath).Hash.ToLower()

$path = Join-Path $ApprovalsDir 'approvals.json'
$approvals = @(); $gates = @()
if (Test-Path $path) {
    $prev = [System.IO.File]::ReadAllText((Resolve-Path $path).Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    if (-not $SolutionId) { $SolutionId = $prev.solutionId }
    $approvals = @($prev.approvals | Where-Object { $_ }); $gates = @($prev.gates | Where-Object { $_ })
}
if (-not $SolutionId) { Write-Host 'ERROR -SolutionId is required when approvals.json does not exist yet'; exit 2 }
$n = 0; foreach ($g in $gates) { if ($g.id -match '^G(\d+)$' -and [int]$Matches[1] -gt $n) { $n = [int]$Matches[1] } }
$row = [ordered]@{ id = "G$($n + 1)"; gate = $Gate; approver = $Approver; approvedOn = $ApprovedOn; lldPath = $LldPath; lldSha256 = $sha; artifacts = @($Artifacts) }
$gates = [object[]]($gates + [object[]]@($row))
$obj = [ordered]@{ schemaVersion = 1; solutionId = $SolutionId; approvals = [object[]]$approvals; gates = $gates }
if (-not (Test-Path $ApprovalsDir)) { New-Item -ItemType Directory -Path $ApprovalsDir | Out-Null }
[System.IO.File]::WriteAllText($path, ((To-Json $obj) + "`n"), (New-Object System.Text.UTF8Encoding $false))
Write-Host "Recorded gate $Gate as $($row.id) (LLD sha256 $sha) in $path"
exit 0

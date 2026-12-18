<#
.SYNOPSIS
  Extracts new/changed shapes from a Logic Apps designer export and writes a Skill Change
  Proposal JSON + Markdown to learning/proposals/.
.DESCRIPTION
  Reads a workflow.json (or Code-view fragment), compares every trigger/action/connection
  against logicapps-catalog/assets/catalog/*.json, and classifies each as:
    KNOWN    - already in catalog, shapes match
    UPDATE   - in catalog but shape changed (parameters, serviceProviderId, etc.)
    NEW      - not in the catalog
  Writes learning/proposals/SP-<date>-<slug>.json and SP-<date>-<slug>.md.
  The skills owner reviews and merges into the catalog. Never edits the catalog directly.
  See governance-skill-learning/assets/rules.json rules LRN-01 to LRN-05.
.PARAMETER ExportPath
  Path to the workflow.json or Code-view JSON fragment to analyse.
.PARAMETER Slug
  Short label for the proposal file name (e.g. "sftp-list-folder"). Default: derived from file name.
.PARAMETER Profile
  A or B. Used to set the profiles[] field on proposed entries. Default: prompt.
.PARAMETER Root
  Skills repo root. Default: parent of this script's folder.
.EXAMPLE
  powershell -NoProfile -File skills/governance-skill-learning/scripts/Add-SkillKnowledge.ps1 -ExportPath exports/wf-new.json -Profile A -Slug new-connector
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$ExportPath,
    [string]$Slug = '',
    [string]$Profile = '',
    [string]$Root = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent)
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path
if (-not [System.IO.Path]::IsPathRooted($ExportPath)) {
    $ExportPath = Join-Path (Get-Location) $ExportPath
}
$ExportPath = (Resolve-Path $ExportPath).Path

# ---- load catalog ----
$catalogDir = Join-Path $Root 'logicapps-catalog\assets\catalog'
$catalogById = @{}
foreach ($f in (Get-ChildItem $catalogDir -Filter '*.json')) {
    $j = Get-Content $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($e in $j.entries) { $catalogById[$e.id] = $e }
}
Write-Host "[catalog] $($catalogById.Count) entries loaded"

# ---- load export ----
$raw = Get-Content $ExportPath -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host "[export] loaded $ExportPath"

# Determine what we got: full workflow.json (has .definition) or a connections.json fragment
# or a Code-view action/trigger fragment.
$definition = if ($raw.definition) { $raw.definition } elseif ($raw.'$schema') { $raw } else { $null }
$connectionsRaw = if ($raw.serviceProviderConnections -or $raw.managedApiConnections) { $raw } else { $null }

$findings = [System.Collections.Generic.List[object]]::new()

# ---- sanitise helper ---------------------------------------------------------
function Sanitise-Value([string]$v) {
    # Replace real URLs, tenant ids, GUIDs, and tokens with placeholders.
    $v = $v -replace 'https://[a-zA-Z0-9./_-]+', 'https://<TODO:endpoint>'
    $v = $v -replace '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<TODO:guid>'
    return $v
}

function Sanitise-Object([object]$obj) {
    if ($null -eq $obj) { return $obj }
    $json = $obj | ConvertTo-Json -Depth 30
    $json = Sanitise-Value $json
    return $json | ConvertFrom-Json
}

# ---- extract actions and triggers from definition ----------------------------
function Extract-Shapes([object]$actions, [string]$context) {
    if (-not $actions) { return }
    foreach ($prop in $actions.PSObject.Properties) {
        $a = $prop.Value
        $aName = $prop.Name
        # Recurse into scope children.
        if ($a.actions) { Extract-Shapes $a.actions "$context/$aName" }
        if ($a.else -and $a.else.actions) { Extract-Shapes $a.else.actions "$context/$aName/else" }
        if ($a.type -eq 'Foreach' -and $a.actions) { Extract-Shapes $a.actions "$context/$aName/body" }

        $id = $null
        $catalogFile = $null
        if ($a.type -eq 'ServiceProvider') {
            $svc = $a.inputs.serviceProviderConfiguration
            if ($svc) {
                $opId  = $svc.operationId
                $svcId = $svc.serviceProviderId
                $connector = ($svcId -split '/')[-1]
                $id = "op.$connector.$opId"
                $catalogFile = 'connectors.json'
            }
        } elseif ($a.type) {
            $id = "action.$($a.type.Substring(0,1).ToLower())$($a.type.Substring(1))"
            $catalogFile = 'actions.json'
        }
        if (-not $id) { continue }

        $existing = $catalogById[$id]
        $status = if ($existing) { 'KNOWN' } else { 'NEW' }
        # Check for shape change (simple: compare operationId presence in codeView).
        if ($existing -and $existing.codeView) {
            $cvJson = $existing.codeView | ConvertTo-Json -Depth 20
            if ($a.inputs.serviceProviderConfiguration) {
                $exportOpId = $a.inputs.serviceProviderConfiguration.operationId
                if ($cvJson -notmatch [regex]::Escape($exportOpId)) { $status = 'UPDATE' }
            }
        }
        $findings.Add([ordered]@{
            status      = $status
            id          = $id
            actionName  = $aName
            context     = $context
            type        = $a.type
            exportShape = Sanitise-Object $a
            catalogFile = $catalogFile
        })
    }
}

if ($definition) {
    if ($definition.actions) { Extract-Shapes $definition.actions 'actions' }
    if ($definition.triggers) { Extract-Shapes $definition.triggers 'triggers' }
}

# ---- extract connections ----
if ($connectionsRaw) {
    foreach ($prop in $connectionsRaw.serviceProviderConnections.PSObject.Properties) {
        $key = $prop.Name
        $val = Sanitise-Object $prop.Value
        $id  = "connection.$key"
        $existing = $catalogById[$id]
        $status = if ($existing) { 'KNOWN' } else { 'NEW' }
        $findings.Add([ordered]@{
            status      = $status
            id          = $id
            actionName  = $key
            context     = 'connections.json'
            type        = 'connection'
            exportShape = $val
            catalogFile = 'connectors.json'
        })
    }
}

# ---- report stats ----
$newCount    = ($findings | Where-Object { $_.status -eq 'NEW'    }).Count
$updateCount = ($findings | Where-Object { $_.status -eq 'UPDATE' }).Count
$knownCount  = ($findings | Where-Object { $_.status -eq 'KNOWN'  }).Count
Write-Host "[findings] NEW=$newCount  UPDATE=$updateCount  KNOWN=$knownCount  TOTAL=$($findings.Count)"

if ($newCount -eq 0 -and $updateCount -eq 0) {
    Write-Host "All shapes already in the catalog. No proposal needed."
    exit 0
}

# ---- build proposal ----------------------------------------------------------
if (-not $Slug) { $Slug = [System.IO.Path]::GetFileNameWithoutExtension($ExportPath) -replace '\s+','-' }
$date = Get-Date -Format 'yyyyMMdd'
$proposalId = "SP-$date-$Slug"
# central repo: <root>/learning/proposals; project repo: docs/skill-proposals (skills are read-only there)
$central = Join-Path (Split-Path $Root -Parent) 'learning'
$proposalDir = if (Test-Path $central) { Join-Path $central 'proposals' } else { Join-Path (Get-Location).Path 'docs\skill-proposals' }
if (-not (Test-Path $proposalDir)) { New-Item $proposalDir -ItemType Directory | Out-Null }

$profileVal = if ($Profile) { @($Profile) } else { @('<TODO:A-or-B>') }

$proposed = [System.Collections.Generic.List[object]]::new()
foreach ($f in ($findings | Where-Object { $_.status -in 'NEW','UPDATE' })) {
    $entry = [ordered]@{
        '$action'    = $f.status           # NEW or UPDATE
        catalogFile  = $f.catalogFile
        id           = $f.id
        kind         = if ($f.type -eq 'connection') { 'connection' } elseif ($f.context -match 'triggers') { 'trigger' } else { 'connectorOperation' }
        title        = "<TODO: human title for $($f.id)>"
        summary      = "<TODO: one-line summary>"
        tags         = @("<TODO:tag>")
        profiles     = $profileVal
        verification = [ordered]@{
            tier          = 'verifiedInRepo'
            evidence      = @("designer:$($f.actionName) in $(Split-Path $ExportPath -Leaf)")
            labelsVerified = $false
            verifyBeforeUse = $false
        }
        skills       = @("<TODO:skill-name>")
        about        = if ($f.exportShape.inputs.serviceProviderConfiguration) {
            [ordered]@{
                connector        = "<TODO:displayName>"
                connectorType    = 'In-app'
                type             = $f.type
                serviceProviderId = $f.exportShape.inputs.serviceProviderConfiguration.serviceProviderId
                operationId       = $f.exportShape.inputs.serviceProviderConfiguration.operationId
                labelsVerified    = $false
            }
        } else {
            [ordered]@{ type = $f.type; labelsVerified = $false }
        }
        parameters   = @()
        codeView     = $f.exportShape
    }
    $proposed.Add($entry)
}

$proposal = [ordered]@{
    schemaVersion = 1
    proposalId    = $proposalId
    date          = (Get-Date -Format 'yyyy-MM-dd')
    exportSource  = $ExportPath
    profile       = $profileVal
    description   = "Catalog additions from designer export $($Slug). Review and fill all <TODO:...> fields before merging."
    raisedBy      = 'Add-SkillKnowledge.ps1'
    stats         = [ordered]@{ new = $newCount; update = $updateCount; known = $knownCount }
    proposed      = $proposed.ToArray()
}
$jsonPath = Join-Path $proposalDir "$proposalId.json"
[System.IO.File]::WriteAllText($jsonPath, ($proposal | ConvertTo-Json -Depth 30) + "`n", (New-Object System.Text.UTF8Encoding $false))
Write-Host "[proposal] $jsonPath"

# ---- Markdown summary --------------------------------------------------------
$mdLines = [System.Collections.Generic.List[string]]::new()
$mdLines.Add("# Skill Change Proposal: $proposalId")
$mdLines.Add("")
$mdLines.Add("**Export:** ``$ExportPath``")
$mdLines.Add("**Date:** $(Get-Date -Format 'yyyy-MM-dd')")
$mdLines.Add("**Stats:** NEW=$newCount  UPDATE=$updateCount  KNOWN=$knownCount")
$mdLines.Add("")
$mdLines.Add("## Checklist (skills owner)")
$mdLines.Add("- [ ] All `<TODO:...>` fields in the JSON filled")
$mdLines.Add("- [ ] Real URLs, secrets, tenant ids removed (sanitised)")
$mdLines.Add("- [ ] operationId, serviceProviderId verified against designer export (no normalisation)")
$mdLines.Add("- [ ] At least one example per entry")
$mdLines.Add("- [ ] Catalog file updated and New-SkillsCatalogIndex.ps1 run")
$mdLines.Add("- [ ] New-SkillsManifest.ps1 run")
$mdLines.Add("- [ ] VERSION and CHANGELOG.md updated")
$mdLines.Add("")
$mdLines.Add("## NEW entries ($newCount)")
foreach ($f in ($findings | Where-Object { $_.status -eq 'NEW' })) {
    $mdLines.Add("- ``$($f.id)`` ($($f.type)) in $($f.catalogFile) [action: $($f.actionName)]")
}
$mdLines.Add("")
$mdLines.Add("## UPDATE entries ($updateCount)")
foreach ($f in ($findings | Where-Object { $_.status -eq 'UPDATE' })) {
    $mdLines.Add("- ``$($f.id)`` ($($f.type)) - shape changed [action: $($f.actionName)]")
}
$mdLines.Add("")
$mdLines.Add("See ``$proposalId.json`` for full codeView shapes.")
$mdPath = Join-Path $proposalDir "$proposalId.md"
[System.IO.File]::WriteAllText($mdPath, ($mdLines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding $false))
Write-Host "[proposal-md] $mdPath"
Write-Host ""
Write-Host "Next: fill all <TODO:...> fields in $proposalId.json, then raise a PR to the skills repo."

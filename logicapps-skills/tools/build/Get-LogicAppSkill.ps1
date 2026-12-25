<#
.SYNOPSIS
  Token-lean skill and catalog lookup helper.
  Returns only the requested sections so the agent spends few tokens.
.DESCRIPTION
  Reads logicapps-catalog/assets/index.json (fast path) then opens skill.json or catalog files as needed.
  Always use this instead of reading entire skill.json files directly.
.PARAMETER Name
  Skill name(s), catalog entry id(s), or '*' for all. Wildcards supported.
.PARAMETER Sections
  Skill sections to return (comma-separated). Valid:
    rules, procedure, decisionTables, templates, examples, notes, antiPatterns, checklist,
    all (returns everything), summary (returns just name+title+description+summary+whenToUse)
  Default: summary
.PARAMETER Phase
  Filter skills by phase (start|governance|requirements|hld|lld|build|generate|review|
  verify|document|release|operate|special|reference|learn).
.PARAMETER Tag
  Filter catalog entries by tag substring.
.PARAMETER CatalogKind
  Filter catalog entries by kind (trigger|action|connection|connectorOperation|pattern|...).
.PARAMETER Root
  Skills repo root. Default: parent of this script's folder.
.EXAMPLE
  powershell -NoProfile -File tools/build/Get-LogicAppSkill.ps1 -Name logicapps-workflow-generator -Sections rules,procedure
.EXAMPLE
  powershell -NoProfile -File tools/build/Get-LogicAppSkill.ps1 -Phase generate
.EXAMPLE
  powershell -NoProfile -File tools/build/Get-LogicAppSkill.ps1 -Name "trigger.serviceBus*" -Sections all
#>
param(
    [string]$Name = '*',
    [string]$Sections = 'summary',
    [string]$Phase = '',
    [string]$Tag = '',
    [string]$CatalogKind = '',
    [string]$Root = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent)
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path
$indexPath = Join-Path $Root 'skills\logicapps-catalog\assets\index.json'
$index = Get-Content $indexPath -Raw -Encoding UTF8 | ConvertFrom-Json

# Requested sections.
$allSections = @('rules','procedure','decisionTables','templates','examples','notes','antiPatterns','checklist')
$wantedSections = if ($Sections -eq 'all') { $allSections } elseif ($Sections -eq 'summary') { @() } else { $Sections.Split(',').Trim() }

# ---- skill match ----
$skillPattern = $Name -replace '\*','.*'
$matchedSkills = $index.skills | Where-Object {
    ($Name -eq '*' -or $_.name -match $skillPattern) -and
    (-not $Phase -or $_.phase -eq $Phase)
}

$results = [System.Collections.Generic.List[object]]::new()

foreach ($sk in $matchedSkills) {
    $obj = [ordered]@{
        name        = $sk.name
        title       = $sk.title
        description = $sk.description
        phase       = $sk.phase
        status      = $sk.status
        summary     = $sk.summary
        whenToUse   = $sk.whenToUse
    }
    if ($wantedSections.Count -gt 0) {
        # Load full skill.json.
        $skillPath = Join-Path (Join-Path $Root 'skills') $sk.rules
        if (Test-Path $skillPath) {
            $full = Get-Content $skillPath -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($sec in $wantedSections) {
                if ($full.$sec) { $obj[$sec] = $full.$sec }
            }
        }
    }
    $results.Add($obj)
}

# ---- catalog entry match ----
$catalogPattern = $Name -replace '\*','.*'
$matchedEntries = $index.entries | Where-Object {
    ($Name -eq '*' -or $_.id -match $catalogPattern) -and
    (-not $Tag  -or ($_.tags | Where-Object { $_ -match $Tag })) -and
    (-not $CatalogKind -or $_.kind -eq $CatalogKind)
}

$catalogResults = [System.Collections.Generic.List[object]]::new()
foreach ($e in $matchedEntries) {
    # Only return entries when an explicit catalog pattern or kind/tag filter was given.
    if ($Name -ne '*' -or $Tag -or $CatalogKind) {
        if ($Sections -eq 'all') {
            # Load the full entry from its catalog file.
            $catFilePath = Join-Path $Root ('skills\logicapps-catalog\assets\' + ($e.file -replace '/','\'))
            if (Test-Path $catFilePath) {
                $catFile = Get-Content $catFilePath -Raw -Encoding UTF8 | ConvertFrom-Json
                $full = $catFile.entries | Where-Object { $_.id -eq $e.id } | Select-Object -First 1
                if ($full) { $catalogResults.Add($full); continue }
            }
        }
        $catalogResults.Add([ordered]@{
            id       = $e.id
            kind     = $e.kind
            title    = $e.title
            tags     = $e.tags
            profiles = $e.profiles
            tier     = $e.tier
            skills   = $e.skills
            file     = $e.file
        })
    }
}

$output = [ordered]@{}
if ($results.Count -gt 0)       { $output['skills']  = $results.ToArray() }
if ($catalogResults.Count -gt 0) { $output['catalog'] = $catalogResults.ToArray() }

if ($output.Count -eq 0) {
    Write-Host "No matches for Name='$Name' Phase='$Phase' Tag='$Tag' Kind='$CatalogKind'"
} else {
    $output | ConvertTo-Json -Depth 20
}

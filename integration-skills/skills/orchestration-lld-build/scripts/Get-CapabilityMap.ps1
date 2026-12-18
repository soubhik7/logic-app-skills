<#
.SYNOPSIS
  Capability map + build plan for a solution spec (orchestration-lld-build, create mode).
  Reads the solution spec, the workflow specs it points to, orchestration-lld-build/assets/capabilities.json
  and the skill contracts in logicapps-catalog/assets/index.json, then reports for every artifact:
    - required capabilities (artifact:<type> + derived from the workflow spec + explicit)
    - status per capability: COVERED (approved skill or approved shared asset) / PARTIAL (only proposed skills or
      user-provided assets) / GAP (none; planned assets still count as GAP)
    - the builder skill (entrypoint first, then approved, then proposed) and the build order (dependsOn + type order)
    - REUSE for artifacts with reuseAsset, and reuse candidates from standards-shared-assets/assets/assets.json
  With -OutDir it also writes gap-intake.json (one question set per GAP, earlier answers kept) for skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1.
  Create mode only: an artifact whose target already exists is reported as EXISTS and the run exits 2.
.PARAMETER SolutionSpec  Path of the solution spec JSON (orchestration-lld-build/assets/spec/solution-spec.schema.json).
.PARAMETER TargetBase    Folder that solution.targetRoot is relative to (default: current directory).
.PARAMETER OutDir        Optional: write capability-map.json and CAPABILITY-MAP.md here (e.g. docs/integrations/<solution.id>).
.PARAMETER Root          Skills repo root (default: parent of this script's folder).
.OUTPUTS
  Markdown on stdout. Exit 0 = map produced (GAPs are listed, not fatal); 1 = invalid spec; 2 = a target already exists.
.EXAMPLE
  powershell -NoProfile -File skills/orchestration-lld-build/scripts/Get-CapabilityMap.ps1 -SolutionSpec orchestration-lld-build/assets/spec/examples/invoice-queue-to-api.solution.json
#>
param(
    [Parameter(Mandatory = $true)][string]$SolutionSpec,
    [string]$TargetBase = (Get-Location).Path,
    [string]$OutDir = '',
    [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
# $PSScriptRoot is empty in param defaults of advanced scripts on Windows PowerShell 5.1
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
function Read-Json([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json }
function To-Json($o) { return (($o | ConvertTo-Json -Depth 12) -replace '\\u003c', '<' -replace '\\u003e', '>' -replace '\\u0027', "'" -replace '\\u0026', '&') }

$errs = New-Object System.Collections.Generic.List[string]
if (-not (Test-Path $SolutionSpec)) { Write-Host "ERROR solution spec not found: $SolutionSpec"; exit 1 }
$specPath = (Resolve-Path $SolutionSpec).Path
$specDir = Split-Path $specPath -Parent
try { $spec = Read-Json $specPath } catch { Write-Host "ERROR solution spec is not valid JSON - $($_.Exception.Message)"; exit 1 }

# ---- vocabulary + skill contracts ----
$capFile = Join-Path $Root 'orchestration-lld-build\assets\capabilities.json'
$vocab = @{}
foreach ($c in @((Read-Json $capFile).capabilities)) { $vocab[$c.id] = $c.title }
$capIntake = @{}
foreach ($c in @((Read-Json $capFile).capabilities)) { if ($c.intake) { $capIntake[$c.id] = @($c.intake) } }
$index = Read-Json (Join-Path $Root 'logicapps-catalog\assets\index.json')
$contracted = @($index.skills | Where-Object { $_.contract })
if (-not $contracted.Count) { Write-Host 'ERROR logicapps-catalog/assets/index.json has no skill contracts - run tools/build/New-SkillsCatalogIndex.ps1'; exit 1 }
# shared assets registry (standards-shared-assets): existing assets that provide capabilities
$assetFile = Join-Path $Root 'standards-shared-assets\assets\assets.json'
$assets = @()
if (Test-Path $assetFile) { $assets = @((Read-Json $assetFile).assets | Where-Object { $_ -and $_.status -ne 'deprecated' }) }
$assetById = @{}; foreach ($x in $assets) { $assetById[$x.id] = $x }

# ---- spec checks (schema essentials; PowerShell 5.1 has no JSON-schema validator) ----
$types = 'logicapp-project', 'liquid-map', 'xslt-map', 'custom-code-function', 'servicebus-entity', 'apim-api', 'sql-script', 'unit-tests', 'integration-tests', 'pipeline', 'function-app', 'infra-bicep', 'shared-workflow'
$typeOrder = @{}; for ($i = 0; $i -lt $types.Count; $i++) { $typeOrder[$types[$i]] = $i }
# build order by type when dependsOn does not decide: code and maps before the workflows that call them, tests and pipeline last
$buildRank = @{ 'infra-bicep' = 0; 'function-app' = 0; 'shared-workflow' = 3; 'custom-code-function' = 0; 'liquid-map' = 1; 'xslt-map' = 1; 'sql-script' = 2; 'servicebus-entity' = 3; 'logicapp-project' = 4; 'apim-api' = 5; 'unit-tests' = 6; 'integration-tests' = 6; 'pipeline' = 7 }
if ($spec.schemaVersion -ne 1) { $errs.Add('schemaVersion must be 1') }
if (-not $spec.solution) { $errs.Add('solution is missing') }
else {
    foreach ($k in 'id', 'name', 'mode', 'profile') { if (-not $spec.solution.$k) { $errs.Add("solution.$k is missing") } }
    if (-not $spec.solution.lld -or -not $spec.solution.lld.path) { $errs.Add('solution.lld.path is missing') }
    if ($spec.solution.mode -and $spec.solution.mode -ne 'create') { $errs.Add("solution.mode '$($spec.solution.mode)' is not supported - only 'create' (update of existing artifacts is not available yet)") }
    if ($spec.solution.profile -and $spec.solution.profile -notin 'A', 'B') { $errs.Add("solution.profile must be A or B") }
}
$arts = @($spec.artifacts)
if (-not $arts.Count) { $errs.Add('artifacts must contain at least one artifact') }
$ids = @{}
foreach ($a in $arts) {
    if (-not $a.id) { $errs.Add('artifact without id'); continue }
    if ($ids.ContainsKey($a.id)) { $errs.Add("duplicate artifact id $($a.id)") } else { $ids[$a.id] = $a }
    if ($a.type -notin $types) { $errs.Add("$($a.id): unknown type '$($a.type)' (allowed: $($types -join ', '))") }
    if (-not @($a.lldRefs).Count) { $errs.Add("$($a.id): lldRefs is required (traceability to the LLD)") }
    foreach ($c in @($a.capabilities)) { if ($c -and -not $vocab.ContainsKey($c)) { $errs.Add("$($a.id): capability '$c' is not in capabilities.json") } }
    if ($a.reuseAsset) {
        if (-not $assetById.ContainsKey($a.reuseAsset)) { $errs.Add("$($a.id): reuseAsset '$($a.reuseAsset)' is not in standards-shared-assets/assets/assets.json") }
        elseif ($assetById[$a.reuseAsset].status -eq 'planned') { $errs.Add("$($a.id): reuseAsset '$($a.reuseAsset)' is planned (not built yet) - remove reuseAsset until it exists") }
        if ($a.type -eq 'logicapp-project') { $errs.Add("$($a.id): reuseAsset is not allowed on a logicapp-project (the project is always built)") }
    }
    if ($a.type -eq 'logicapp-project') {
        if (-not $a.workflowSpec) { $errs.Add("$($a.id): workflowSpec is required for logicapp-project") }
        elseif (-not (Test-Path (Join-Path $specDir $a.workflowSpec))) { $errs.Add("$($a.id): workflowSpec not found: $($a.workflowSpec)") }
    }
}
foreach ($a in $arts) { foreach ($d in @($a.dependsOn)) { if ($d -and -not $ids.ContainsKey($d)) { $errs.Add("$($a.id): dependsOn unknown artifact '$d'") } } }
foreach ($q in @($spec.openQuestions)) { if ($q -and $q.status -notin 'open', 'answered', 'assumed') { $errs.Add("openQuestion $($q.id): status must be open, answered or assumed") } }
if ($errs.Count) { $errs | ForEach-Object { Write-Host "ERROR $_" }; Write-Host "`nSolution spec INVALID ($($errs.Count))"; exit 1 }

# ---- derive capabilities from a workflow spec ----
function Add-StepCaps($steps, $set) {
    foreach ($st in @($steps)) {
        if (-not $st) { continue }
        switch ($st.kind) {
            'http'    { $set['connector:http'] = 1 }
            'xslt'    { $set['transform:xslt'] = 1 }
            'liquid'  { $set['transform:liquid'] = 1 }
            'foreach' { $set['pattern:loop'] = 1 }
            'if'      { $set['pattern:condition'] = 1 }
            'workflow' { $set['pattern:child-workflow'] = 1 }
            'solacePublish' { $set['connector:solace'] = 1 }
        }
        if ($st.catalogId -and $st.catalogId -match '^op\.([A-Za-z0-9]+)\.') { $set['connector:' + $Matches[1]] = 1 }
        Add-StepCaps $st.then $set; Add-StepCaps $st.else $set; Add-StepCaps $st.body $set
    }
}
# ---- artifact decision table (B-301): where each artifact / step lives in Azure, and why ----
$placementByType = @{
    'logicapp-project'     = @('Logic App Standard workflow', 'orchestration, routing, retries and connector calls belong in a workflow')
    'liquid-map'           = @('Map file in the Logic App (Artifacts/Maps)', 'declarative JSON/text mapping, no code needed')
    'xslt-map'             = @('Map file in the Logic App (Artifacts/Maps)', 'declarative XML mapping, no code needed')
    'custom-code-function' = @('Local custom function in the Logic App project (InvokeFunction)', 'logic that expressions/maps cannot express (regex, crypto, binary) and only this Logic App needs')
    'function-app'         = @('Azure Function App (own deployment)', 'code shared by several integrations, own scaling/identity, or heavy compute')
    'servicebus-entity'    = @('Infrastructure: Service Bus queue/topic definition', 'messaging entities are provisioned, not coded in the workflow')
    'infra-bicep'          = @('Infrastructure as code (Bicep)', 'Azure resources, identities and RBAC the build depends on are provisioned, not hand-created')
    'apim-api'             = @('API Management front door', 'a consumer calls the integration over HTTP: auth, throttling and contract belong at the edge')
    'shared-workflow'      = @('Shared child workflow (shared component)', 'behaviour reused by several workflows (token, logging, lookup) is called, not copied')
    'sql-script'           = @('SQL database scripts', 'schema/stored-procedure objects are deployed to the database')
    'unit-tests'           = @('Test project (workflow unit tests)', 'workflow behaviour verified without deploying')
    'integration-tests'    = @('Test project (integration tests)', 'end-to-end behaviour verified against an environment')
    'pipeline'             = @('Deployment pipeline', 'repeatable deployment across the five environments')
}
$placementByStepKind = @{
    'http'            = @('Logic App HTTP action', 'call to an external/internal API; URL and keys from app settings')
    'serviceProvider' = @('Logic App built-in connector action', 'in-app connector (Service Bus, SFTP, Blob) with its connection in connections.json')
    'liquid'          = @('Map in the Logic App', 'declarative JSON mapping executed by the Liquid action')
    'xslt'            = @('Map in the Logic App', 'declarative XML mapping executed by the Xslt action')
    'workflow'        = @('Shared / child workflow', 'reusable behaviour called from this workflow')
    'compose'         = @('Logic App workflow', 'data shaping with expressions')
    'setVariable'     = @('Logic App workflow', 'workflow state')
    'parseJson'       = @('Logic App workflow', 'typed access to a JSON payload')
    'select'          = @('Logic App workflow', 'array reshape with expressions')
    'query'           = @('Logic App workflow', 'array filter with expressions')
    'wait'            = @('Logic App workflow', 'delay in the flow')
    'if'              = @('Logic App workflow', 'branching')
    'foreach'         = @('Logic App workflow', 'iteration')
    'raw'             = @('Logic App workflow (verbatim action)', 'shape taken from a designer export')
}
$workflowSteps = @{}
function Get-StepRows($steps, [string]$wfName, $rows) {
    foreach ($st in @($steps)) {
        if (-not $st) { continue }
        $pl = $placementByStepKind[[string]$st.kind]; if (-not $pl) { $pl = @('Logic App workflow', 'not classified') }
        $stepName = if ($st.name) { $st.name } else { $st.id }
        $rows.Add([ordered]@{ workflow = $wfName; step = $st.id; name = $stepName; kind = $st.kind; target = $pl[0]; reason = $pl[1] })
        Get-StepRows $st.then $wfName $rows; Get-StepRows $st.else $wfName $rows; Get-StepRows $st.body $wfName $rows
    }
}
$workflowNames = @{}
function Get-WorkflowCaps($a) {
    $set = [ordered]@{}
    $wf = Read-Json (Join-Path $specDir $a.workflowSpec)
    foreach ($c in @($wf.connections)) { if ($c.catalogId -match '^connection\.([A-Za-z0-9]+)$') { $set['connector:' + $Matches[1]] = 1 } }
    if (@($wf.project.secretSettings).Count) { $set['pattern:settings-keyvault'] = 1 }
    $names = New-Object System.Collections.Generic.List[string]
    $stepRows = New-Object System.Collections.Generic.List[object]
    foreach ($w in @($wf.workflows)) {
        $names.Add($w.name)
        if ($w.trigger.type) { $set['trigger:' + $w.trigger.type] = 1 }
        $set['pattern:try-catch'] = 1
        if (-not $w.logging -or $w.logging.sink -ne 'none') { $set['pattern:logging-common-logger'] = 1 }
        Add-StepCaps $w.steps $set
        Get-StepRows $w.steps $w.name $stepRows
    }
    $workflowSteps[$a.id] = $stepRows.ToArray()
    $workflowNames[$a.id] = $names.ToArray()
    return @($set.Keys)
}

# ---- coverage ----
function Get-Coverage([string]$cap) {
    $prov = @($contracted | Where-Object { @($_.contract.provides) -contains $cap -and @($_.contract.modes) -contains 'create' -and $_.status -ne 'deprecated' })
    $approved = @($prov | Where-Object { $_.status -eq 'approved' })
    $ast = @($assets | Where-Object { @($_.provides) -contains $cap })
    $astReady = @($ast | Where-Object { $_.status -eq 'approved' })
    $astProposed = @($ast | Where-Object { $_.status -eq 'proposed' })
    $status = if (-not $vocab.ContainsKey($cap)) { 'GAP' } elseif ($approved.Count -or $astReady.Count) { 'COVERED' } elseif ($prov.Count -or $astProposed.Count) { 'PARTIAL' } else { 'GAP' }
    $builder = @($prov | Where-Object { $_.contract.entrypoint }) + @($approved | Where-Object { -not $_.contract.entrypoint }) + @($prov | Where-Object { $_.status -ne 'approved' -and -not $_.contract.entrypoint })
    return [ordered]@{ capability = $cap; status = $status; providers = [object[]]@($builder | ForEach-Object { $_.name }); entrypoint = (@($builder | Where-Object { $_.contract.entrypoint } | ForEach-Object { $_.contract.entrypoint }) | Select-Object -First 1); known = $vocab.ContainsKey($cap)
        assets = [object[]]@($ast | ForEach-Object { "$($_.id) ($($_.status))" }); assetIds = [object[]]@($ast | Where-Object { $_.status -ne 'planned' } | ForEach-Object { $_.id }) }
}

function Get-Placement($a) {
    if ($a.reuseAsset) { return [ordered]@{ target = "Shared component (existing asset $($a.reuseAsset))"; reason = 'reused, not built (confirmed in the gap intake)' } }
    $pl = $placementByType[[string]$a.type]; if (-not $pl) { $pl = @('(not classified)', '') }
    $reason = if ($a.placementReason) { [string]$a.placementReason } else { $pl[1] }
    return [ordered]@{ target = $pl[0]; reason = $reason }
}
$targetRoot = if ($spec.solution.targetRoot) { Join-Path $TargetBase $spec.solution.targetRoot } else { $null }
$results = New-Object System.Collections.Generic.List[object]
foreach ($a in $arts) {
    $caps = [ordered]@{}
    $caps['artifact:' + $a.type] = 'type'
    if ($a.type -eq 'logicapp-project') { foreach ($c in (Get-WorkflowCaps $a)) { if (-not $caps.Contains($c)) { $caps[$c] = 'workflowSpec' } } }
    foreach ($c in @($a.capabilities)) { if ($c -and -not $caps.Contains($c)) { $caps[$c] = 'explicit' } }
    $cov = @(foreach ($k in $caps.Keys) { $r = Get-Coverage $k; $r.source = $caps[$k]; $r })
    $main = $cov[0]
    $exists = @()
    if ($targetRoot -and $workflowNames.ContainsKey($a.id)) { $exists = @($workflowNames[$a.id] | Where-Object { Test-Path (Join-Path $targetRoot $_) }) }
    $state = if ($exists.Count) { 'EXISTS' } elseif ($a.reuseAsset) { 'REUSE' } elseif (@($cov | Where-Object { $_.status -eq 'GAP' }).Count) { 'GAP' } elseif (@($cov | Where-Object { $_.status -eq 'PARTIAL' }).Count) { 'PARTIAL' } else { 'COVERED' }
    $builder = if ($a.reuseAsset) { "reuse $($a.reuseAsset)" } else { (@($main.providers) | Select-Object -First 1) }
    # an asset that provides one of this artifact's capabilities could replace building it
    $suggest = @()
    if (-not $a.reuseAsset -and $a.type -ne 'logicapp-project') { $suggest = @($cov | ForEach-Object { $_.assetIds } | Where-Object { $_ } | Select-Object -Unique) }
    $results.Add([ordered]@{
        id = $a.id; type = $a.type; name = $a.name; lldRefs = [object[]]@($a.lldRefs); dependsOn = [object[]]@($a.dependsOn | Where-Object { $_ })
        state = $state; builder = $builder; entrypoint = $(if ($a.reuseAsset) { $null } else { $main.entrypoint }); reuseAsset = $a.reuseAsset; reuseCandidates = [object[]]$suggest
        existingTargets = [object[]]$exists; workflows = [object[]]@($workflowNames[$a.id]); capabilities = [object[]]$cov
        placement = (Get-Placement $a); steps = [object[]]@($workflowSteps[$a.id])
    })
}

# ---- build order: dependsOn first, then type rank, then spec order ----
$order = New-Object System.Collections.Generic.List[object]
$done = @{}
$pending = New-Object System.Collections.Generic.List[object]; foreach ($r in $results) { $pending.Add($r) }
while ($pending.Count) {
    $ready = @($pending | Where-Object { $deps = @($_.dependsOn); -not @($deps | Where-Object { -not $done.ContainsKey($_) }).Count })
    if (-not $ready.Count) { Write-Host "ERROR dependsOn cycle between: $(@($pending | ForEach-Object { $_.id }) -join ', ')"; exit 1 }
    $next = $ready | Sort-Object { $buildRank[$_.type] }, { $results.IndexOf($_) } | Select-Object -First 1
    $order.Add($next); $done[$next.id] = 1; [void]$pending.Remove($next)
}

# ---- report ----
$allCaps = @($results | ForEach-Object { $_.capabilities } | Group-Object { $_.capability } | ForEach-Object { $_.Group[0] })
$nCov = @($allCaps | Where-Object { $_.status -eq 'COVERED' }).Count
$nPar = @($allCaps | Where-Object { $_.status -eq 'PARTIAL' }).Count
$nGap = @($allCaps | Where-Object { $_.status -eq 'GAP' }).Count
$existing = @($results | Where-Object { $_.state -eq 'EXISTS' })
$md = New-Object System.Collections.Generic.List[string]
$md.Add("# Capability map - $($spec.solution.id) $($spec.solution.name)")
$md.Add('')
$md.Add("Mode: create | Profile: $($spec.solution.profile) | LLD: $($spec.solution.lld.path) v$($spec.solution.lld.version) | Skills: v$($index.skillsVersion)")
$md.Add("Capabilities: $nCov COVERED / $nPar PARTIAL / $nGap GAP | Artifacts: $($results.Count) | Existing targets: $($existing.Count)")
$md.Add('')
$md.Add('## Build plan')
$md.Add('| # | Artifact | Type | State | Builder skill | Entrypoint | Depends on | LLD refs |')
$md.Add('|---|---|---|---|---|---|---|---|')
$n = 0
foreach ($r in $order) { $n++; $b = if ($r.builder) { $r.builder } else { '(none - GAP: raise SP)' }; $md.Add("| $n | $($r.id) | $($r.type) | $($r.state) | $b | $(if ($r.entrypoint) { '`' + $r.entrypoint + '`' } elseif ($r.builder -and $r.state -ne 'REUSE') { 'manual (follow skill)' } else { '-' }) | $(@($r.dependsOn) -join ', ') | $(@($r.lldRefs) -join '; ') |") }
$md.Add('')
$md.Add('## Artifact decision table (where each artifact lives and why)')
$md.Add('| Artifact | Type | Azure target | Reason |')
$md.Add('|---|---|---|---|')
foreach ($r in $order) { $md.Add("| $($r.id) | $($r.type) | $($r.placement.target) | $($r.placement.reason) |") }
$stepRowsAll = @($order | ForEach-Object { $_.steps } | Where-Object { $_ })
if ($stepRowsAll.Count) {
    $md.Add('')
    $md.Add('## Step placement (per LLD step)')
    $md.Add('| Workflow | Step | Action | Kind | Azure target | Reason |')
    $md.Add('|---|---|---|---|---|---|')
    foreach ($sr in $stepRowsAll) { $md.Add("| $($sr.workflow) | $($sr.step) | $($sr.name) | $($sr.kind) | $($sr.target) | $($sr.reason) |") }
}
$md.Add('')
$md.Add('## Capabilities per artifact')
$md.Add('| Artifact | Capability | Source | Status | Skills | Shared assets |')
$md.Add('|---|---|---|---|---|---|')
foreach ($r in $order) { foreach ($c in $r.capabilities) { $p = if (@($c.providers).Count) { @($c.providers) -join ', ' } elseif (-not $c.known) { '(not in capabilities.json)' } else { '-' }; $as = if (@($c.assets).Count) { @($c.assets) -join ', ' } else { '-' }; $md.Add("| $($r.id) | $($c.capability) | $($c.source) | $($c.status) | $p | $as |") } }
$reuse = @($order | Where-Object { @($_.reuseCandidates | Where-Object { $_ }).Count })
if ($reuse.Count) {
    $md.Add('')
    $md.Add('## Reuse candidates (set artifact.reuseAsset in the solution spec to reuse instead of building)')
    foreach ($r in $reuse) { $md.Add("- $($r.id): $(@($r.reuseCandidates) -join ', ')") }
}
$gaps = @($allCaps | Where-Object { $_.status -ne 'COVERED' })
$gapOnly = @($gaps | Where-Object { $_.status -eq 'GAP' })
if ($gaps.Count) {
    $md.Add('')
    $md.Add('## GAP / PARTIAL actions')
    foreach ($g in $gaps) {
        if ($g.status -eq 'GAP') {
            if (@($g.assets).Count) { $md.Add("- GAP $($g.capability): requested asset not built yet ($(@($g.assets) -join ', ')). Stub the call with <TODO:...>; when it exists answer the gap again with 'existing'.") }
            else { $md.Add("- GAP $($g.capability): no skill or shared asset provides it. Ask the user (gap-intake.json): existing asset / new asset / stub. Answers -> skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 (standards-shared-assets).") }
        } else { $md.Add("- PARTIAL $($g.capability): only proposed skills or user-provided assets ($(@(@($g.providers) + @($g.assets)) -join ', ')). Use them; list the output under UNVERIFIED.") }
    }
}
if ($existing.Count) {
    $md.Add('')
    $md.Add('## BLOCKED - targets already exist (create mode only)')
    foreach ($r in $existing) { $md.Add("- $($r.id): $(@($r.existingTargets) -join ', ') already exist under $($spec.solution.targetRoot). Update mode is not available; do not overwrite.") }
}
$open = @($spec.openQuestions | Where-Object { $_ -and $_.status -eq 'open' })
if ($open.Count) {
    $md.Add('')
    $md.Add('## Open questions (Gate A)')
    foreach ($q in $open) { $md.Add("- $($q.id) [$($q.lldRef)] $($q.question) - proposed default: $($q.proposedDefault)") }
}
$text = $md -join "`n"

if ($OutDir) {
    if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $obj = [ordered]@{ solution = $spec.solution.id; mode = 'create'; skillsVersion = $index.skillsVersion; summary = [ordered]@{ covered = $nCov; partial = $nPar; gap = $nGap; existing = $existing.Count }; buildOrder = [object[]]@($order | ForEach-Object { $_.id }); artifacts = [object[]]$order.ToArray() }
    [System.IO.File]::WriteAllText((Join-Path $OutDir 'capability-map.json'), ((To-Json $obj) + "`n"), $utf8)
    [System.IO.File]::WriteAllText((Join-Path $OutDir 'CAPABILITY-MAP.md'), ($text + "`n"), $utf8)

    # gap-intake.json: one entry per GAP for the user to answer (existing / new / stub); earlier answers are kept
    $intakePath = Join-Path $OutDir 'gap-intake.json'
    $prev = @{}
    if (Test-Path $intakePath) { foreach ($g in @((Read-Json $intakePath).gaps)) { if ($g -and $g.answer -and $g.answer.choice) { $prev[$g.capability] = $g.answer } } }
    $generic = @()
    $saPath = Join-Path $Root 'standards-shared-assets\assets\rules.json'
    if (Test-Path $saPath) { $generic = @(@((Read-Json $saPath).decisionTables | Where-Object { $_.id -eq 'SA-DT-intake' })[0].rows | ForEach-Object { $_.question }) }
    $intake = [ordered]@{
        schemaVersion = 1
        solution      = $spec.solution.id
        lld           = $spec.solution.lld.path
        description   = 'Answer each gap with the user: answer.choice = existing | new | stub. existing -> fill answer.asset (standards-shared-assets/assets/schema/asset.schema.json, names only); new -> fill answer.request. Then run skills/standards-shared-assets/scripts/Add-AssetKnowledge.ps1 -IntakeFile <this file>.'
        gaps          = [object[]]@(foreach ($g in $gapOnly) {
            $arts = @($results | Where-Object { @($_.capabilities | Where-Object { $_.capability -eq $g.capability }).Count })
            $ans = if ($prev.ContainsKey($g.capability)) { $prev[$g.capability] } else {
                [ordered]@{
                    choice  = $null
                    asset   = [ordered]@{ id = 'asset.<name>'; title = ''; kind = ''; owner = ''; provides = [object[]]@($g.capability); environments = [ordered]@{}; invocation = [ordered]@{ type = ''; uriSetting = ''; authentication = [ordered]@{ type = ''; secretSettings = [object[]]@() } }; keyVaultSecrets = [object[]]@(); evidence = [ordered]@{ source = 'user-provided'; reference = '' } }
                    request = [ordered]@{ purpose = ''; inputs = ''; outputs = ''; hosting = ''; owner = ''; neededBy = '' }
                }
            }
            [ordered]@{
                capability = $g.capability
                title      = $vocab[$g.capability]
                artifacts  = [object[]]@($arts | ForEach-Object { [ordered]@{ id = $_.id; lldRefs = $_.lldRefs } })
                planned    = [object[]]@($g.assets)
                questions  = [object[]]@($generic + @($capIntake[$g.capability]))
                answer     = $ans
            }
        })
    }
    if ($gapOnly.Count -or (Test-Path $intakePath)) { [System.IO.File]::WriteAllText($intakePath, ((To-Json $intake) + "`n"), $utf8) }
}
Write-Output $text
if ($existing.Count) { exit 2 }
exit 0

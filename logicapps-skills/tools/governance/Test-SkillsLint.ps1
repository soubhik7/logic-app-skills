<#
.SYNOPSIS
  Central-repo lint (CI gate for every pull request). Skills follow the Agent Skills spec (https://agentskills.io/specification):
  skills/<name>/SKILL.md (frontmatter + body) rendered from skills/<name>/assets/rules.json.
  Checks:
    - folder name / frontmatter name / rules.json name agree; name and description limits; metadata values are strings
    - SKILL.md and references/*.md are current renders of rules.json (tools/governance/convert_skill_md.py --check)
    - SKILL.md < 500 lines and ~5000 tokens; references/ one level deep; compatibility only on skills with scripts/
    - rules.json: required fields, unique rule ids, related/loadFirst resolve, ownership status, contract vocabulary,
      catalogue references, skill listed in the standards-project skill map or README
    - no secrets / e-mail addresses in skill files
    - data assets: catalogue ids unique and index.json current, verified registry, generator + orchestrator specs, shared assets
    - agents/*.agent.md, instructions/*.instructions.md, prompts/*.prompt.md, hooks/*.json are well-formed
    - every skill has evals/activation.json; all eval files pass tools/eval/skill_evals.py check (D6)
    - VERSION / CHANGELOG / skills-ownership.json consistent
  Exit 1 on any error.
.PARAMETER Root  Central repo root (default: two levels above this script).
#>
param([string]$Root = '')
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent }
$Root = (Resolve-Path $Root).Path
$errs = New-Object System.Collections.Generic.List[string]
$warns = New-Object System.Collections.Generic.List[string]
function Read-Text([string]$p) { return [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) }
$skillsDir = Join-Path $Root 'skills'
$skillDirs = @(Get-ChildItem $skillsDir -Directory | Sort-Object Name)
$skillNames = @($skillDirs | ForEach-Object Name)
$stdPath = Join-Path $skillsDir 'standards-project\assets\rules.json'
$std = if (Test-Path $stdPath) { Read-Text $stdPath } else { '' }
$readme = if (Test-Path (Join-Path $Root 'README.md')) { Read-Text (Join-Path $Root 'README.md') } else { '' }
$phases = 'design', 'build', 'verify', 'operate'

# Minimal YAML frontmatter reader for the Agent Skills subset: top-level scalars + one 'metadata' map of scalars.
function Read-Frontmatter([string]$text) {
    $m = [regex]::Match($text, '\A---\r?\n(.*?)\r?\n---\r?\n', 'Singleline')
    if (-not $m.Success) { return $null }
    $fm = [ordered]@{ metadata = [ordered]@{} }
    $inMeta = $false
    foreach ($line in ($m.Groups[1].Value -split '\r?\n')) {
        if ($line -match '^\s*$') { continue }
        if ($line -match '^metadata:\s*$') { $inMeta = $true; continue }
        if ($line -match '^  ([A-Za-z0-9_-]+):\s*(.*)$' -and $inMeta) { $fm.metadata[$Matches[1]] = (ConvertFrom-YamlScalar $Matches[2]); continue }
        if ($line -match '^([A-Za-z0-9_-]+):\s*(.*)$') { $inMeta = $false; $fm[$Matches[1]] = (ConvertFrom-YamlScalar $Matches[2]); continue }
        $fm['_unparsed'] = $line
    }
    return $fm
}
function ConvertFrom-YamlScalar([string]$v) {
    $v = $v.Trim()
    if ($v.StartsWith('"')) { return ($v | ConvertFrom-Json) }   # double-quoted YAML == JSON string
    if ($v.StartsWith("'")) { return $v.Substring(1, $v.Length - 2).Replace("''", "'") }
    return $v
}

# ---- capability vocabulary (skill contracts) ----
$capIds = @{}
$capPath = Join-Path $skillsDir 'orchestration-lld-build\assets\capabilities.json'
if (Test-Path $capPath) {
    try {
        foreach ($c in @((Read-Text $capPath | ConvertFrom-Json).capabilities)) {
            if ($capIds.ContainsKey($c.id)) { $errs.Add("capabilities.json : duplicate capability $($c.id)") } else { $capIds[$c.id] = 1 }
            if ($c.id -notmatch '^(artifact|trigger|connector|transform|pattern|capability|check):[A-Za-z0-9-]+$') { $errs.Add("capabilities.json : bad capability id $($c.id)") }
        }
    } catch { $errs.Add("capabilities.json invalid JSON - $($_.Exception.Message)") }
} else { $errs.Add('skills/orchestration-lld-build/assets/capabilities.json missing') }

# ---- catalogue ids ----
$catIds = @{}
$catRefs = New-Object System.Collections.Generic.List[object]
$catDir = Join-Path $skillsDir 'logicapps-catalog\assets\catalog'
if (Test-Path $catDir) {
    foreach ($cf in (Get-ChildItem $catDir -Filter '*.json')) {
        try { $cj = (Read-Text $cf.FullName) | ConvertFrom-Json } catch { $errs.Add("catalog/$($cf.Name) : invalid JSON - $($_.Exception.Message)"); continue }
        foreach ($ce in @($cj.entries)) {
            if (-not $ce.id) { $errs.Add("catalog/$($cf.Name) : entry without id"); continue }
            if ($catIds.ContainsKey($ce.id)) { $errs.Add("catalog : duplicate id $($ce.id) ($($cf.Name), $($catIds[$ce.id]))") } else { $catIds[$ce.id] = $cf.Name }
            foreach ($r in @($ce.related)) { if ($r) { $catRefs.Add(@($ce.id, [string]$r)) } }
            if ($ce.settings -and $ce.settings.applicable) { foreach ($r in @($ce.settings.applicable)) { if ($r) { $catRefs.Add(@($ce.id, [string]$r)) } } }
            foreach ($s in @($ce.skills)) { if ($s -and $skillNames -notcontains $s) { $errs.Add("catalog/$($cf.Name) : $($ce.id) names unknown skill '$s'") } }
        }
    }
}
function Test-CatalogRef([string]$r) {
    if ($r.EndsWith('*')) { $p = $r.Substring(0, $r.Length - 1); foreach ($k in $catIds.Keys) { if ($k.StartsWith($p)) { return $true } }; return $false }
    return $catIds.ContainsKey($r)
}
foreach ($pair in $catRefs) { if (-not (Test-CatalogRef $pair[1])) { $errs.Add("catalog : $($pair[0]) references unknown id $($pair[1])") } }

# ---- render agreement (SKILL.md + references are generated from rules.json) ----
$py = Get-Command python3 -ErrorAction SilentlyContinue; if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
if ($py) {
    $out = & $py.Source (Join-Path $PSScriptRoot 'convert_skill_md.py') $skillsDir --check 2>&1
    if ($LASTEXITCODE -ne 0) { foreach ($l in @($out)) { if ("$l" -like 'STALE *') { $errs.Add("$l") } } ; if (-not ($out | Where-Object { "$_" -like 'STALE *' })) { $errs.Add("convert_skill_md.py --check failed: $($out -join ' ')") } }
} else { $warns.Add('python not found - SKILL.md render agreement not checked (rule/checklist id check still runs)') }

# ---- per-skill evals (D6): every skill has evals/activation.json; eval files are well-formed ----
foreach ($dir in $skillDirs) { if (-not (Test-Path (Join-Path $dir.FullName 'evals\activation.json'))) { $errs.Add("$($dir.Name) : evals/activation.json missing (decision D6)") } }
if ($py) {
    $out = & $py.Source (Join-Path $Root 'tools\eval\skill_evals.py') check --root $Root 2>&1
    if ($LASTEXITCODE -ne 0) { foreach ($l in @($out)) { if ("$l" -like 'ERROR *') { $errs.Add("evals: $("$l".Substring(6))") } } }
}

# ---- skills ----
$ownForSkills = $null
try { $ownForSkills = Read-Text (Join-Path $Root 'skills-ownership.json') | ConvertFrom-Json } catch { }
foreach ($dir in $skillDirs) {
    $n = $dir.Name
    if ($n -notmatch '^[a-z0-9]+(-[a-z0-9]+)*$' -or $n.Length -gt 64) { $errs.Add("$n : name must be 1-64 lowercase letters/digits separated by single hyphens") }
    $md = Join-Path $dir.FullName 'SKILL.md'
    $rj = Join-Path $dir.FullName 'assets\rules.json'
    if (-not (Test-Path $md)) { $errs.Add("$n : SKILL.md missing"); continue }
    if (-not (Test-Path $rj)) { $errs.Add("$n : assets/rules.json missing"); continue }
    if (Test-Path (Join-Path $dir.FullName 'skill.json')) { $errs.Add("$n : skill.json at the skill root is retired - the source is assets/rules.json") }
    $mdText = Read-Text $md
    $fm = Read-Frontmatter $mdText
    if (-not $fm) { $errs.Add("$n/SKILL.md : no YAML frontmatter"); continue }
    if ($fm.Contains('_unparsed')) { $errs.Add("$n/SKILL.md : frontmatter line not understood: $($fm._unparsed)") }
    try { $s = (Read-Text $rj) | ConvertFrom-Json } catch { $errs.Add("$n/assets/rules.json : invalid JSON - $($_.Exception.Message)"); continue }

    # Agent Skills spec
    if ($fm.name -ne $n) { $errs.Add("$n/SKILL.md : frontmatter name '$($fm.name)' must equal the folder name") }
    if ($s.name -ne $n) { $errs.Add("$n/assets/rules.json : name '$($s.name)' must equal the folder name") }
    $d = [string]$fm.description
    if (-not $d) { $errs.Add("$n/SKILL.md : description missing") }
    elseif ($d.Length -gt 1024) { $errs.Add("$n/SKILL.md : description is $($d.Length) chars (max 1024)") }
    elseif ($d.Length -lt 40) { $errs.Add("$n/SKILL.md : description must be >= 40 chars (say what it does and when to use it)") }
    if ($d -ne [string]$s.description) { $errs.Add("$n : SKILL.md description differs from rules.json") }
    foreach ($k in $fm.Keys) { if ($k -notin 'name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools') { $errs.Add("$n/SKILL.md : unknown frontmatter field '$k'") } }
    if ($fm.Contains('allowed-tools')) { $errs.Add("$n/SKILL.md : allowed-tools is experimental - do not use (decision D3)") }
    $hasScripts = Test-Path (Join-Path $dir.FullName 'scripts')
    if ($fm.compatibility -and ([string]$fm.compatibility).Length -gt 500) { $errs.Add("$n/SKILL.md : compatibility > 500 chars") }
    if ($hasScripts -and -not $fm.compatibility) { $errs.Add("$n/SKILL.md : has scripts/ but no compatibility (Requires PowerShell 7+ (pwsh))") }
    if (-not $hasScripts -and $fm.compatibility) { $errs.Add("$n/SKILL.md : compatibility set but the skill has no scripts/") }
    foreach ($k in 'title', 'status', 'since', 'phase', 'profiles', 'group') { if (-not $fm.metadata.Contains($k)) { $errs.Add("$n/SKILL.md : metadata.$k missing") } }
    if ($fm.metadata.phase -and $phases -notcontains $fm.metadata.phase) { $errs.Add("$n/SKILL.md : metadata.phase '$($fm.metadata.phase)' must be one of $($phases -join ', ')") }
    if ($fm.metadata.status -and $fm.metadata.status -ne $s.status) { $errs.Add("$n : metadata.status '$($fm.metadata.status)' differs from rules.json '$($s.status)'") }
    if ($n -notlike "$($s.group)-*" -and $n -ne $s.group -and -not ($s.group -eq 'logicapps-transforms' -and $n -like 'logicapps-transform*')) { $errs.Add("$n : name must start with its group '$($s.group)-'") }
    $lines = ($mdText -split "`n").Count
    if ($lines -ge 500) { $errs.Add("$n/SKILL.md : $lines lines (spec: keep under 500 - move detail to references/)") }
    if ($mdText.Length -gt 20000) { $errs.Add("$n/SKILL.md : ~$([int]($mdText.Length / 4)) tokens (budget ~5000) - move detail to references/") }
    $refDir = Join-Path $dir.FullName 'references'
    if ((Test-Path $refDir) -and (Get-ChildItem $refDir -Directory)) { $errs.Add("$n/references : keep references one level deep (no sub-folders)") }
    foreach ($r in @($s.rules)) { if ($r.id -and $mdText -notmatch [regex]::Escape("**$($r.id)**")) { $errs.Add("$n/SKILL.md : rule $($r.id) from rules.json is missing") } }
    foreach ($c in @($s.checklist)) { if ($c.id -and $mdText -notmatch [regex]::Escape("**$($c.id)**")) { $errs.Add("$n/SKILL.md : checklist $($c.id) from rules.json is missing") } }

    # rules.json content
    foreach ($k in 'title', 'description', 'status', 'since', 'phase', 'profiles', 'summary', 'whenToUse', 'loadFirst', 'related', 'rules', 'checklist', 'group') { if ($null -eq $s.$k) { $errs.Add("$n/assets/rules.json : missing '$k'") } }
    $ids = @{}
    foreach ($r in @($s.rules)) {
        if ($ids.ContainsKey($r.id)) { $errs.Add("$n/assets/rules.json : duplicate rule id $($r.id)") } else { $ids[$r.id] = 1 }
        if ($r.level -notin 'must', 'mustNot', 'should', 'shouldNot', 'may', 'info') { $errs.Add("$n/assets/rules.json : rule $($r.id) level '$($r.level)' must be must|mustNot|should|shouldNot|may|info") }
    }
    foreach ($r in (@($s.related) + @($s.loadFirst) + @($s.next))) { if ($r -and $r -notmatch '[ (]' -and $skillNames -notcontains $r) { $errs.Add("$n/assets/rules.json : unknown skill reference '$r'") } }
    if ($ownForSkills -and $ownForSkills.skills.$n -and $s.status -ne $ownForSkills.skills.$n.status) { $errs.Add("$n/assets/rules.json : status '$($s.status)' differs from skills-ownership.json") }
    if ($s.contract) {
        if (-not @($s.contract.provides).Count) { $errs.Add("$n/assets/rules.json : contract.provides is empty") }
        foreach ($p in @($s.contract.provides)) { if (-not $capIds.ContainsKey([string]$p)) { $errs.Add("$n/assets/rules.json : contract provides unknown capability '$p' (add it to orchestration-lld-build/assets/capabilities.json)") } }
        foreach ($m in @($s.contract.modes)) { if ($m -notin 'create', 'update') { $errs.Add("$n/assets/rules.json : contract mode '$m' must be create or update") } }
        if (-not @($s.contract.modes).Count) { $errs.Add("$n/assets/rules.json : contract.modes is empty") }
    }
    foreach ($r in (@($s.catalogRefs) + @($s.findingRefs))) { if ($r -and $catIds.Count -and -not (Test-CatalogRef ([string]$r))) { $errs.Add("$n/assets/rules.json : unresolved catalog reference $r") } }
    if ($n -ne 'standards-project' -and $std -notmatch [regex]::Escape($n) -and $readme -notmatch [regex]::Escape($n)) { $errs.Add("$n : not listed in the standards-project skill map or README") }
    foreach ($f in (Get-ChildItem $dir.FullName -Recurse -File)) {
        $t = Read-Text $f.FullName
        if ($t -match '(?i)(AccountKey|SharedAccessKey|client_secret|password)\s*[=:]\s*["'']?[A-Za-z0-9+/=_-]{12,}') { $errs.Add("$n/$($f.Name) : possible secret") }
        if ($t -match '[A-Za-z0-9._%+-]+@(?!example\.|appsetting)[A-Za-z0-9.-]+\.(com|net|org)\b' -and $f.Extension -ne '.ps1') { $errs.Add("$n/$($f.Name) : contains an email address") }
    }
}

# ---- agents / instructions / prompts / hooks ----
foreach ($f in @(Get-ChildItem (Join-Path $Root 'agents') -Filter '*.agent.md' -ErrorAction SilentlyContinue)) {
    $fm = Read-Frontmatter (Read-Text $f.FullName)
    if (-not $fm) { $errs.Add("agents/$($f.Name) : no frontmatter"); continue }
    if (-not $fm.description) { $errs.Add("agents/$($f.Name) : description missing") }
}
foreach ($f in @(Get-ChildItem (Join-Path $Root 'instructions') -Filter '*.instructions.md' -ErrorAction SilentlyContinue)) {
    $fm = Read-Frontmatter (Read-Text $f.FullName)
    if (-not $fm -or -not $fm.applyTo) { $errs.Add("instructions/$($f.Name) : frontmatter with applyTo required") }
}
foreach ($f in @(Get-ChildItem (Join-Path $Root 'prompts') -Filter '*.prompt.md' -ErrorAction SilentlyContinue)) {
    $fm = Read-Frontmatter (Read-Text $f.FullName)
    if (-not $fm -or -not $fm.description) { $errs.Add("prompts/$($f.Name) : frontmatter with description required") }
}
foreach ($f in @(Get-ChildItem (Join-Path $Root 'hooks') -Filter '*.json' -ErrorAction SilentlyContinue)) {
    try {
        $h = Read-Text $f.FullName | ConvertFrom-Json
        if ($h.version -ne 1) { $errs.Add("hooks/$($f.Name) : version must be 1") }
        foreach ($ev in $h.hooks.PSObject.Properties) {
            foreach ($e in @($ev.Value)) {
                if ($e.type -ne 'command') { $errs.Add("hooks/$($f.Name) : $($ev.Name) entry type must be 'command'") }
                if (-not $e.bash) { $errs.Add("hooks/$($f.Name) : $($ev.Name) needs a 'bash' command (the cloud agent ignores 'powershell')") }
                foreach ($m in [regex]::Matches("$($e.bash) $($e.powershell)", 'hooks/scripts/[A-Za-z0-9-]+\.ps1')) {
                    if (-not (Test-Path (Join-Path $Root $m.Value))) { $errs.Add("hooks/$($f.Name) : $($m.Value) not found") }
                }
            }
        }
    } catch { $errs.Add("hooks/$($f.Name) : invalid JSON - $($_.Exception.Message)") }
}

# ---- registry / version / ownership ----
try { Read-Text (Join-Path $skillsDir 'governance-grounding\assets\verified-registry.json') | ConvertFrom-Json | Out-Null } catch { $errs.Add("verified-registry.json invalid: $($_.Exception.Message)") }
$versionPath = Join-Path $Root 'VERSION'
if (-not (Test-Path $versionPath)) { $errs.Add('VERSION file missing') }
$clPath = Join-Path $Root 'CHANGELOG.md'
if (-not (Test-Path $clPath)) { $errs.Add('CHANGELOG.md missing') }
elseif (Test-Path $versionPath) {
    $v = (Read-Text $versionPath).Trim()
    if ((Read-Text $clPath) -notmatch "(?m)^## $([regex]::Escape($v))\b") { $errs.Add("CHANGELOG.md has no '## $v' entry") }
}
$ownPath = Join-Path $Root 'skills-ownership.json'
if (-not (Test-Path $ownPath)) { $errs.Add('skills-ownership.json missing') }
else {
    try {
        $own = Read-Text $ownPath | ConvertFrom-Json
        $listed = @($own.skills.PSObject.Properties.Name)
        foreach ($d in $skillNames) {
            $e = $own.skills.$d
            if (-not $e) { $errs.Add("$d : not in skills-ownership.json"); continue }
            if (-not $e.owner -or $e.owner -notmatch '^@') { $errs.Add("$d : owner must be a group handle (@org/team)") }
            if ($own.statusValues -notcontains $e.status) { $errs.Add("$d : invalid status '$($e.status)'") }
        }
        foreach ($l in $listed) { if ($skillNames -notcontains $l) { $errs.Add("skills-ownership.json lists unknown skill $l") } }
    } catch { $errs.Add("skills-ownership.json invalid: $($_.Exception.Message)") }
}

# ---- generator / orchestrator assets ----
foreach ($pair in @(
        @('logicapps-workflow-generator', @('assets\spec\workflow-spec.schema.json', 'assets\spec\examples\queue-to-api.spec.json', 'assets\spec\examples\http-api.spec.json', 'assets\spec\examples\transform-and-call.spec.json')),
        @('orchestration-lld-build', @('assets\capabilities.json', 'assets\spec\solution-spec.schema.json', 'assets\spec\examples\invoice-queue-to-api.solution.json')))) {
    foreach ($p in $pair[1]) {
        $fp = Join-Path (Join-Path $skillsDir $pair[0]) $p
        if (-not (Test-Path $fp)) { $errs.Add("$($pair[0])/$p missing"); continue }
        try { Read-Text $fp | ConvertFrom-Json | Out-Null } catch { $errs.Add("$($pair[0])/$p invalid JSON - $($_.Exception.Message)") }
    }
}

# ---- shared assets registry ----
$assetPath = Join-Path $skillsDir 'standards-shared-assets\assets\assets.json'
if (Test-Path $assetPath) {
    try {
        $assetIds = @{}
        foreach ($a in @((Read-Text $assetPath | ConvertFrom-Json).assets)) {
            if (-not $a) { continue }
            if ($a.id -notmatch '^asset\.[a-z0-9-]+$') { $errs.Add("assets.json : bad asset id '$($a.id)'"); continue }
            if ($assetIds.ContainsKey($a.id)) { $errs.Add("assets.json : duplicate asset $($a.id)") } else { $assetIds[$a.id] = 1 }
            if ($a.status -notin 'approved', 'proposed', 'planned', 'deprecated') { $errs.Add("assets.json : $($a.id) invalid status '$($a.status)'") }
            if (-not @($a.provides).Count) { $errs.Add("assets.json : $($a.id) provides nothing") }
            foreach ($p in @($a.provides)) { if ($capIds.Count -and -not $capIds.ContainsKey([string]$p)) { $errs.Add("assets.json : $($a.id) provides unknown capability '$p'") } }
            if ($a.invocation -and $a.invocation.uriSetting -match '^(?i)https?://') { $errs.Add("assets.json : $($a.id) invocation.uriSetting must be a setting NAME, not a URL") }
            if (-not $a.evidence -or -not $a.evidence.source) { $errs.Add("assets.json : $($a.id) evidence.source missing") }
        }
    } catch { $errs.Add("standards-shared-assets/assets/assets.json invalid JSON - $($_.Exception.Message)") }
}

# ---- index.json current ----
$idxPath = Join-Path $skillsDir 'logicapps-catalog\assets\index.json'
if ($catIds.Count) {
    if (-not (Test-Path $idxPath)) { $errs.Add('logicapps-catalog/assets/index.json missing (run tools/build/New-SkillsCatalogIndex.ps1)') }
    else {
        try {
            $idx = Read-Text $idxPath | ConvertFrom-Json
            $idxIds = @($idx.entries | ForEach-Object { $_.id })
            foreach ($k in $catIds.Keys) { if ($idxIds -notcontains $k) { $errs.Add("index.json is stale: missing $k (run tools/build/New-SkillsCatalogIndex.ps1)") } }
            foreach ($k in $idxIds) { if (-not $catIds.ContainsKey($k)) { $errs.Add("index.json lists unknown id $k") } }
            $idxSkills = @($idx.skills | ForEach-Object { $_.name })
            foreach ($d in $skillNames) { if ($idxSkills -notcontains $d) { $errs.Add("index.json is stale: skill $d missing (run tools/build/New-SkillsCatalogIndex.ps1)") } }
            foreach ($d in $idxSkills) { if ($skillNames -notcontains $d) { $errs.Add("index.json lists unknown skill $d") } }
        } catch { $errs.Add("index.json invalid: $($_.Exception.Message)") }
    }
}

foreach ($w in $warns) { Write-Host "WARN  $w" }
if ($errs.Count) { $errs | ForEach-Object { Write-Host "ERROR $_" }; Write-Host "`nLint FAILED ($($errs.Count))"; exit 1 }
Write-Host "Lint OK ($($skillNames.Count) skills)"; exit 0

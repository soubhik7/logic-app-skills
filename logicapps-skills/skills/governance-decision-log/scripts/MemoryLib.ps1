# Shared helpers for per-LLD memory in docs/integrations/<ID>/memory/ (dot-sourced by Add-MemoryEntry.ps1,
# Get-IntegrationMemory.ps1 and the hooks). Not a command itself. Works on Windows PowerShell 5.1 and pwsh 7.
#
# Files:  memory/episodes.md (type episode) | memory/lld.md (scope lld) | memory/workflows/<wf-name>.md (scope wf-name)
# Entry:  ## MEM-<ID>-<NNN>  <title>
#         - type / scope / status / lld-sha / recorded / source / links / outcome / workflows / supersedes / text
# Format and rules: templates/integration-scaffold/docs/integrations/_template/memory/README.md

$script:MemoryFields = 'type', 'scope', 'status', 'lld-sha', 'recorded', 'source', 'links', 'outcome', 'workflows', 'supersedes', 'text'
$script:MemoryTypes = 'episode', 'fact', 'lesson', 'known-issue'
$script:MemoryStatuses = 'proposed', 'active', 'stale', 'superseded'
$script:MemoryOutcomes = 'passed', 'failed', 'blocked', 'partial'
$script:MemUtf8 = New-Object System.Text.UTF8Encoding $false

# Same secret patterns as the guard hook (built from fragments so the repo's own secret scan stays clean).
# Each element is parenthesised: in @('a' + 'b', 'c') the comma binds tighter than '+', which would fold the
# whole list into ONE string that never matches.
$script:MemorySecretRx = @(
    ('(?i)(Account' + 'Key|SharedAccess' + 'Key|client_' + 'secret|clientSecret|pass' + 'word|pwd)\s*[=:]\s*["'']?[A-Za-z0-9+/=_\-]{12,}'),
    ('(?i)[?&]s' + 'ig=[A-Za-z0-9%+/=]{20,}'),
    ('-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE ' + 'KEY-----'),
    ('\bAK' + 'IA[0-9A-Z]{16}\b'),
    ('\b(gh' + 'p|gho|ghs|github_' + 'pat)_[A-Za-z0-9_]{20,}'),
    ('\bxo' + 'x[abpr]-[A-Za-z0-9-]{10,}'),
    ('(?i)Endpoint=sb://[^;\s]+;SharedAccessKeyName=[^;\s]+;SharedAccess' + 'Key=[^;\s"'']{10,}'),
    ('(?i)\bBearer\s+[A-Za-z0-9\-_]{20,}\.[A-Za-z0-9\-_]{10,}')
)

function Test-MemorySecret([string]$text) {
    foreach ($rx in $script:MemorySecretRx) { if ($text -match $rx) { return $true } }
    return $false
}

function Get-MemoryDir([string]$intDir) { return (Join-Path $intDir 'memory') }

# File that holds entries of a given type/scope.
function Get-MemoryFile([string]$intDir, [string]$type, [string]$scope) {
    $m = Get-MemoryDir $intDir
    if ($type -eq 'episode') { return (Join-Path $m 'episodes.md') }
    if ($scope -eq 'lld') { return (Join-Path $m 'lld.md') }
    return (Join-Path (Join-Path $m 'workflows') "$scope.md")
}

# All memory files of an integration (episodes, lld, every workflow file except _template.md).
function Get-MemoryFiles([string]$intDir) {
    $m = Get-MemoryDir $intDir
    $files = New-Object System.Collections.Generic.List[string]
    foreach ($f in @('episodes.md', 'lld.md')) { $p = Join-Path $m $f; if (Test-Path $p) { $files.Add($p) } }
    $wd = Join-Path $m 'workflows'
    if (Test-Path $wd) {
        foreach ($f in (Get-ChildItem $wd -Filter '*.md' -File | Where-Object { $_.Name -notlike '_*' } | Sort-Object Name)) { $files.Add($f.FullName) }
    }
    return , $files
}

function Read-MemoryEntries([string]$path) {
    if (-not (Test-Path $path)) { return , (New-Object System.Collections.Generic.List[object]) }
    return , (ConvertFrom-MemoryLines ([System.IO.File]::ReadAllLines($path, [System.Text.Encoding]::UTF8)) $path)
}

# Parse entry lines (a whole file or one block). 'line' = 1-based line of the '## MEM-...' header within $lines.
function ConvertFrom-MemoryLines($lines, [string]$path = '') {
    $list = New-Object System.Collections.Generic.List[object]
    $cur = $null; $n = 0
    foreach ($line in $lines) {
        $n++
        if ($line -match '^##\s+(MEM-[A-Za-z0-9]+-\d{3,})\s*(.*)$') {
            $cur = [ordered]@{ id = $Matches[1]; title = $Matches[2].Trim(); file = $path; line = $n; fields = [ordered]@{} }
            $list.Add($cur); continue
        }
        if ($line -match '^##\s') { $cur = $null; continue }
        if ($cur -and $line -match '^\s*-\s*([a-z-]+):\s?(.*)$') {
            $k = $Matches[1]; $v = ($Matches[2] -replace '\s+#\s.*$', '').Trim()
            if ($script:MemoryFields -contains $k) { $cur.fields[$k] = $v }
        }
    }
    return , $list
}

function Read-AllMemory([string]$intDir) {
    $all = New-Object System.Collections.Generic.List[object]
    foreach ($f in (Get-MemoryFiles $intDir)) { foreach ($e in (Read-MemoryEntries $f)) { $all.Add($e) } }
    return , $all
}

function Get-MemField($e, [string]$k) { if ($e.fields.Contains($k)) { return [string]$e.fields[$k] }; return '' }

# Current LLD hash (first 12 hex): the locked sha256 in lld/lld.lock.json, else the hash of lld/lld.md, else 'none'.
function Get-LldShaShort([string]$intDir) {
    $lock = Join-Path $intDir 'lld/lld.lock.json'
    if (Test-Path $lock) {
        try {
            $j = [System.IO.File]::ReadAllText($lock, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ([string]$j.sha256 -match '^[0-9a-fA-F]{64}$') { return ([string]$j.sha256).Substring(0, 12).ToLower() }
        } catch { }
    }
    $lld = Join-Path $intDir 'lld/lld.md'
    if (Test-Path $lld) { return (Get-FileHash -Algorithm SHA256 -Path $lld).Hash.Substring(0, 12).ToLower() }
    return 'none'
}

# Text used for duplicate detection.
function Get-MemoryKey([string]$type, [string]$scope, [string]$text) {
    $t = ($text.ToLower() -replace '\s+', ' ' -replace '[\s\.;,!]+$', '').Trim()
    return "$type|$scope|$t"
}

# Ids that a later entry supersedes (excluded from loading even before a person flips their status).
function Get-SupersededIds($entries) {
    $set = @{}
    foreach ($e in $entries) {
        foreach ($s in ((Get-MemField $e 'supersedes') -split '\s*[,;]\s*')) { if ($s -match '^MEM-') { $set[$s] = $true } }
    }
    return $set
}

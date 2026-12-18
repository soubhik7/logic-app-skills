# Shared helpers for the Copilot hook scripts (dot-sourced; not a hook itself).
# Payload format: camelCase events (sessionId, timestamp, cwd, toolName, toolArgs, toolResult ...).
# See https://docs.github.com/copilot/reference/hooks-reference

$ErrorActionPreference = 'Stop'
$script:Utf8 = New-Object System.Text.UTF8Encoding $false

function Read-HookInput {
    $raw = [Console]::In.ReadToEnd()
    if (-not $raw -or -not $raw.Trim()) { return $null }
    return ($raw | ConvertFrom-Json -Depth 50)
}

function Write-HookOutput($obj) {
    [Console]::Out.Write(($obj | ConvertTo-Json -Depth 10 -Compress))
}

# Repo root: nearest ancestor of $start that has .git (falls back to $start).
function Get-RepoRoot([string]$start) {
    if (-not $start) { $start = (Get-Location).Path }
    $d = $start
    while ($d) {
        if (Test-Path (Join-Path $d '.git')) { return $d }
        $up = Split-Path $d -Parent
        if ($up -eq $d) { break }
        $d = $up
    }
    return $start
}

# Central skills repo (where skills are authored) vs project repo (where they are consumed read-only).
function Test-CentralRepo([string]$root) {
    return (Test-Path (Join-Path $root 'tools/governance/Test-SkillsLint.ps1')) -and (Test-Path (Join-Path $root 'skills'))
}

# Every string value inside an object (toolArgs shapes differ between VS Code, CLI and cloud agent).
function Get-StringValues($o, [System.Collections.Generic.List[string]]$acc) {
    if ($null -eq $o) { return }
    if ($o -is [string]) { $acc.Add($o); return }
    if ($o -is [System.Collections.IEnumerable] -and -not ($o -is [System.Collections.IDictionary])) { foreach ($x in $o) { Get-StringValues $x $acc }; return }
    if ($o -is [System.Collections.IDictionary]) { foreach ($k in $o.Keys) { Get-StringValues $o[$k] $acc }; return }
    if ($o.PSObject) { foreach ($p in $o.PSObject.Properties) { Get-StringValues $p.Value $acc } }
}

# toolArgs may arrive as an object or as a JSON string.
function ConvertTo-ToolArgs($a) {
    if ($a -is [string]) { try { return ($a | ConvertFrom-Json -Depth 50) } catch { return [pscustomobject]@{ raw = $a } } }
    return $a
}

# Candidate file paths a tool call touches: path-like keys + apply_patch headers.
function Get-ToolPaths($toolArgs) {
    $paths = New-Object System.Collections.Generic.List[string]
    if ($null -eq $toolArgs) { return $paths }
    foreach ($p in $toolArgs.PSObject.Properties) {
        if ($p.Name -match '(?i)^(path|paths|file|files|filePath|file_path|filepath|target|targetFile|uri|filename|dirPath|newPath|oldPath)$') {
            $vals = New-Object System.Collections.Generic.List[string]; Get-StringValues $p.Value $vals
            foreach ($v in $vals) { $paths.Add($v) }
        }
    }
    $all = New-Object System.Collections.Generic.List[string]; Get-StringValues $toolArgs $all
    foreach ($s in $all) {
        foreach ($m in [regex]::Matches($s, '(?m)^\*\*\* (?:Add|Update|Delete) File: (.+)$')) { $paths.Add($m.Groups[1].Value.Trim()) }
        foreach ($m in [regex]::Matches($s, '(?m)^\*\*\* Move to: (.+)$')) { $paths.Add($m.Groups[1].Value.Trim()) }
    }
    return $paths
}

# Normalise to a repo-relative forward-slash path ('' when outside the repo).
function ConvertTo-RepoPath([string]$p, [string]$root) {
    if (-not $p) { return '' }
    $p = $p -replace '^file:///?', ''
    $p = [Uri]::UnescapeDataString($p)
    $n = $p.Replace('\', '/')
    $r = $root.Replace('\', '/').TrimEnd('/')
    if ($n -match '^[A-Za-z]:/' -or $n.StartsWith('/')) {
        if ($n.ToLower().StartsWith($r.ToLower() + '/')) { return $n.Substring($r.Length + 1) }
        return $n   # absolute path outside the repo: keep it, patterns still apply
    }
    return ($n -replace '^\./', '')
}

function Test-ReadOnlyTool([string]$name) {
    return $name -match '(?i)^(view|read|read_file|readfile|grep|rg|glob|search|codebase|semantic_search|file_search|list|list_dir|listdir|ls|find|web_fetch|web_search|fetch|ask_user|update_todo|todo|think|problems|changes|usages|githubrepo|get_errors|test_failure)$'
}

function Test-ShellTool([string]$name) {
    return $name -match '(?i)(^|_)(bash|powershell|pwsh|shell|terminal|run_in_terminal|runInTerminal|execute|exec|command)($|_)'
}

# Masks secrets and personal data in free text before it is written to the ledger (the ledger is committed with
# the PR, so a pasted connection string or e-mail address would otherwise land in git history - LBO-12 / SEC-01).
# Integration ids (I002659A), <TODO:...> placeholders and @appsetting() references contain none of these and are kept.
# Patterns are built from fragments so the security scan of this file stays clean; e-mail and phone follow
# skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1.
function Get-RedactedText([string]$text) {
    if (-not $text) { return $text }
    $rules = @(
        @(('-----BEGIN [A-Z ]*PRIVATE ' + 'KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE ' + 'KEY-----|$)'), '[REDACTED:private-key]'),
        @(('\b(?:gh' + 'p|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}|\bgithub_' + 'pat_[A-Za-z0-9_]{20,}'), '[REDACTED:token]'),
        @(('\bxo' + 'x[abprs]-[A-Za-z0-9-]{10,}'), '[REDACTED:token]'),
        @(('\bAK' + 'IA[0-9A-Z]{16}\b'), '[REDACTED:key]'),
        @(('\bsk-' + '(?:ant-|proj-)?[A-Za-z0-9_-]{20,}'), '[REDACTED:key]'),
        @(('\bAI' + 'za[0-9A-Za-z_-]{35}\b'), '[REDACTED:key]'),
        @('\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[REDACTED:jwt]'),
        @('(?i)\b(Bearer|Basic)\s+(?=[A-Za-z._~-]*[0-9+/=])[A-Za-z0-9._~+/=-]{16,}', '$1 [REDACTED]'),   # a token, not the words "Basic authentication"
        @(('(?i)((?:Account' + 'Key|SharedAccess' + 'Key|SharedAccessSignature|client_' + 'secret|clientSecret|pass' + 'word|pwd|api' + 'key|api_' + 'key|access_token|refresh_token|secret)\s*[=:]\s*["'']?)[^"''\s;,&}]{4,}'), '$1[REDACTED]'),
        @(('(?i)([?&](?:s' + 'ig|code|key|token|api-key|subscription-key)=)[^&\s"'']+'), '$1[REDACTED]'),
        @('(?i)(\b[a-z][a-z0-9+.-]*://)[^/\s:@]+:[^/\s@]+@', '$1[REDACTED]@'),
        @('(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])', '[PII:EMAIL]'),
        @('(?<![\w+])\+\d{1,3}(?:[ .\-]?\(?\d{1,5}\)?){2,6}(?![\w])', '[PII:PHONE]'),
        @('(?<![\w(])\(\d{3}\) ?\d{3}-\d{4}(?![\w])', '[PII:PHONE]')
    )
    foreach ($r in $rules) { $text = [regex]::Replace($text, $r[0], $r[1]) }
    return $text
}

# Append one JSON line to .ledger/runs.jsonl (never stores tool output).
function Add-LedgerLine([string]$root, $record) {
    $dir = Join-Path $root '.ledger'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $line = ($record | ConvertTo-Json -Depth 6 -Compress) + "`n"
    [System.IO.File]::AppendAllText((Join-Path $dir 'runs.jsonl'), $line, $script:Utf8)
}

# Integration ids mentioned in text (I002659A, I003797 ...).
function Get-IntegrationIds([string]$text) {
    if (-not $text) { return @() }
    return @([regex]::Matches($text, '\b[A-Z]\d{6}[A-Z]?\b') | ForEach-Object { $_.Value } | Select-Object -Unique)
}

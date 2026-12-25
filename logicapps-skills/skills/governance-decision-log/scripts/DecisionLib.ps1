# Shared parser for docs/integrations/<ID>/decisions.md (dot-sourced by Add-DecisionEntry.ps1,
# Invoke-DecisionReconciliation.ps1 and the agentStop hook). Not a command itself.
#
# Entry format (templates/decision-entry.md):
#   ## DEC-<ID>-<NNN>  <title>
#   - type: design | gate | assumption | deviation | question
#   - status: proposed | approved | rejected | superseded
#   - proposed-by / context / options / decision / rationale / evidence / affects / verify
#   - approved-by / approved-on   (a person only)
#   - supersedes: DEC-...
# A trailing ' # comment' (hash + space) on a field line is ignored.

$script:DecisionFields = 'type', 'status', 'proposed-by', 'context', 'options', 'decision', 'rationale', 'evidence', 'affects', 'verify', 'approved-by', 'approved-on', 'supersedes'
$script:DecisionTypes = 'design', 'gate', 'assumption', 'deviation', 'question'
$script:DecisionStatuses = 'proposed', 'approved', 'rejected', 'superseded'
$script:DecisionRequired = 'type', 'status', 'proposed-by', 'context', 'decision', 'rationale', 'evidence', 'affects', 'verify'

function Read-Decisions([string]$path) {
    $list = New-Object System.Collections.Generic.List[object]
    if (-not (Test-Path $path)) { return , $list }
    $cur = $null
    $n = 0
    foreach ($line in [System.IO.File]::ReadAllLines($path, [System.Text.Encoding]::UTF8)) {
        $n++
        if ($line -match '^##\s+(DEC-[A-Za-z0-9]+-\d{3,})\s*(.*)$') {
            $cur = [ordered]@{ id = $Matches[1]; title = $Matches[2].Trim(); line = $n; fields = [ordered]@{}; unknown = New-Object System.Collections.Generic.List[string] }
            $list.Add($cur)
            continue
        }
        if ($line -match '^##\s') { $cur = $null; continue }
        if ($cur -and $line -match '^\s*-\s*([a-z-]+):\s?(.*)$') {
            $k = $Matches[1]; $v = ($Matches[2] -replace '\s+#\s.*$', '').Trim()
            if ($script:DecisionFields -contains $k) { $cur.fields[$k] = $v } else { $cur.unknown.Add($k) }
        }
    }
    return , $list
}

function Get-DecisionField($d, [string]$k) { if ($d.fields.Contains($k)) { return [string]$d.fields[$k] }; return '' }

# 'a.bicep, b/workflow.json' -> @('a.bicep','b/workflow.json')
function Split-DecisionList([string]$v) {
    if (-not $v) { return @() }
    return @($v -split '\s*[,;]\s*' | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(none|n/a|-)$' })
}

function Get-FileSha256([string]$path) {
    return (Get-FileHash -Algorithm SHA256 -Path $path).Hash.ToLower()
}

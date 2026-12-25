<#
.SYNOPSIS
  Ledger hook for userPromptSubmitted, sessionEnd and errorOccurred: appends one JSON line to .ledger/runs.jsonl.
  The outer loop collects these lines (with decisions, validator results and the agent-vs-merged diff).
  Privacy: never stores tool output; prompts are stored with secrets and personal data masked (Get-RedactedText),
  then truncated (500 chars), with the sha256 of the original. Error messages are masked the same way.
  Cloud agent: files written by hooks are discarded at the end of the job - the outer loop reads the PR instead.
.PARAMETER Event  prompt | end | error
#>
param([Parameter(Mandatory)][ValidateSet('prompt', 'end', 'error')][string]$Event)
. (Join-Path $PSScriptRoot 'HookLib.ps1')
try {
    $in = Read-HookInput
    if (-not $in) { exit 0 }
    $root = Get-RepoRoot ([string]$in.cwd)
    $rec = [ordered]@{ event = $Event; sessionId = $in.sessionId; timestamp = $in.timestamp }
    $lockPath = Join-Path $root '.github/.skills-lock.json'
    if (Test-Path $lockPath) { $rec.skillsVersion = (Get-Content $lockPath -Raw | ConvertFrom-Json).version }
    switch ($Event) {
        'prompt' {
            $p = [string]$in.prompt
            $sha = [System.Security.Cryptography.SHA256]::Create()
            $rec.promptSha256 = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($p))) -replace '-', '').ToLower()
            # Mask first, then cut: a secret that straddles the 500-char boundary must not survive as a fragment.
            $safe = Get-RedactedText $p
            $rec.prompt = if ($safe.Length -gt 500) { $safe.Substring(0, 500) + '...' } else { $safe }
            $rec.integrations = @(Get-IntegrationIds $p)
        }
        'end' { $rec.reason = $in.reason }
        'error' {
            $rec.errorContext = $in.errorContext
            $rec.recoverable = $in.recoverable
            $rec.error = if ($in.error) { Get-RedactedText ([string]$in.error.message) } else { $null }
        }
    }
    Add-LedgerLine $root $rec
    exit 0
}
catch { [Console]::Error.WriteLine("ledger hook error: $($_.Exception.Message)"); exit 0 }

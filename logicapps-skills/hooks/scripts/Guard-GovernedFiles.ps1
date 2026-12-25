<#
.SYNOPSIS
  preToolUse hook (guard). Fails closed: any error denies the call. Prints at most one JSON decision.
  Denies:
    - edits to governed files: synced skills/agents/instructions/prompts/hooks, the lock + manifest, workflows,
      CODEOWNERS, copilot-instructions.md, the Sync-Skills script (project repos);
    - edits to the LLD input docs/integrations/<ID>/lld/** (immutable to the agent, decision D11) - and reads of it
      (view / grep / shell): the original holds personal and client data, the agent reads lld-redacted.md (LBO-12);
    - the agent writing an approval into decisions.md (status: approved|rejected, approved-by, approved-on);
    - hand edits to reconciliation.md and .ledger/** (written by tools / hooks only);
    - direct edits to docs/integrations/<ID>/memory/** (append with Add-MemoryEntry.ps1; facts are activated by a person);
    - secrets in written content or commands;
    - git push, destructive git / Azure commands, execution-policy bypass, download-and-execute.
  Other read-only tools are allowed without inspection. Project-owned files named project-* in agents/, instructions/,
  prompts/ are allowed. In the central skills repo, skill/agent/hook sources may be edited (CODEOWNERS + CI govern them).
.NOTES
  Speed budget < 1 s (pwsh start-up dominates). Tests: tests/hooks/Test-Hooks.ps1.
  Tool names and toolArgs shapes differ between VS Code, CLI and cloud agent, so the script inspects toolArgs
  generically instead of relying on a matcher.
#>
. (Join-Path $PSScriptRoot 'HookLib.ps1')

function Deny([string]$reason) {
    Write-HookOutput ([ordered]@{ permissionDecision = 'deny'; permissionDecisionReason = $reason })
    exit 0
}

try {
    $in = Read-HookInput
    if (-not $in) { Deny 'Guard received no hook payload; denying by default.' }
    $root = Get-RepoRoot ([string]$in.cwd)
    $central = Test-CentralRepo $root
    $tool = [string]$in.toolName
    $targs = ConvertTo-ToolArgs $in.toolArgs

    # ---- the original LLD is not even read (LBO-12): every stage reads docs/integrations/<ID>/lld-redacted.md ----
    # Project repos only; the scaffold's _template folder is exempt. The redaction script and hash commands may name it.
    if (-not $central -and $targs) {
        $lldRx = '(^|/)docs/integrations/(?!_template/)[^/\s"'']+/lld(/|$)'
        $readWhy = 'the original LLD is not read by the agent (LBO-12) - read docs/integrations/<ID>/lld-redacted.md; if it is missing or older than lld/lld.md, run .github/skills/orchestration-lld-build/scripts/Invoke-LldPiiRedaction.ps1 -Integration <ID>'
        if (Test-ShellTool $tool) {
            $strs = New-Object System.Collections.Generic.List[string]
            Get-StringValues $targs $strs
            foreach ($seg in (($strs -join "`n") -split '\|\||&&|[;|\n]')) {
                $s = $seg.Trim().Replace('\', '/')
                if (-not $s) { continue }
                if ($s -match '(?i)^(&\s*)?["'']?(pwsh|powershell)(\.exe)?["'']?\s[^`$]*Invoke-LldPiiRedaction\.ps1' -or $s -match '(?i)^(Get-FileHash|sha256sum|shasum)\b') { continue }
                if ($s -match ($lldRx -replace '\(\^\|/\)', '(^|[\s"''=/])')) { Deny "Blocked: $readWhy." }
            }
        }
        else {
            foreach ($p in @(Get-ToolPaths $targs | ForEach-Object { ConvertTo-RepoPath $_ $root } | Where-Object { $_ })) {
                if ($p -match $lldRx -and $p -notmatch '/\.gitkeep$') { Deny "Blocked: $readWhy." }
            }
        }
    }

    if (Test-ReadOnlyTool $tool) { exit 0 }
    # str_replace_editor with command=view is a read
    if ($targs -and $targs.PSObject.Properties.Name -contains 'command' -and [string]$targs.command -eq 'view' -and -not (Test-ShellTool $tool)) { exit 0 }

    # ---- content the call would write (old_str / oldString excluded: that is existing text) ----
    $content = New-Object System.Collections.Generic.List[string]
    if ($targs) {
        foreach ($p in $targs.PSObject.Properties) {
            if ($p.Name -match '(?i)^old') { continue }
            Get-StringValues $p.Value $content
        }
    }
    $text = $content -join "`n"

    # ---- secrets (patterns built from fragments so the security scan of this file stays clean) ----
    # each element parenthesised: in @('a' + 'b', 'c') the comma binds tighter than '+' and folds the list into one string
    $secretRx = @(
        ('(?i)(Account' + 'Key|SharedAccess' + 'Key|client_' + 'secret|clientSecret|pass' + 'word|pwd)\s*[=:]\s*["'']?[A-Za-z0-9+/=_\-]{12,}'),
        ('(?i)[?&]s' + 'ig=[A-Za-z0-9%+/=]{20,}'),
        ('-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE ' + 'KEY-----'),
        ('\bAK' + 'IA[0-9A-Z]{16}\b'),
        ('\b(gh' + 'p|gho|ghs|github_' + 'pat)_[A-Za-z0-9_]{20,}'),
        ('\bxo' + 'x[abpr]-[A-Za-z0-9-]{10,}'),
        ('(?i)Endpoint=sb://[^;\s]+;SharedAccessKeyName=[^;\s]+;SharedAccess' + 'Key=[^;\s"'']{10,}')
    )
    foreach ($rx in $secretRx) {
        if ($text -match $rx) { Deny 'Blocked: the content looks like a secret. Use a Key Vault reference (@Microsoft.KeyVault(...)) or an app setting name; never write secret values (SEC-01).' }
    }

    $governed = @(
        @{ rx = '(^|/)\.github/skills/'; why = 'synced skills are read-only - raise a Skill Change Proposal (skill governance-skill-learning) instead' },
        @{ rx = '(^|/)\.github/hooks/'; why = 'hooks are governed by the central skills repo' },
        @{ rx = '(^|/)\.github/workflows/'; why = 'CI workflows are governed (CODEOWNERS)' },
        @{ rx = '(^|/)\.github/(agents|instructions|prompts)/(?!project-)[^/]+$'; why = 'synced agents/instructions/prompts are read-only (project files must be named project-*)' },
        @{ rx = '(^|/)\.github/(skills-manifest\.json|\.skills-lock\.json|CODEOWNERS|copilot-instructions\.md)$'; why = 'governance file - changed only by Sync-Skills or a CODEOWNER' },
        @{ rx = '(^|/)CODEOWNERS$'; why = 'CODEOWNERS is governed' },
        @{ rx = '(^|/)pipelines/scripts/Sync-Skills\.ps1$'; why = 'the sync script is governed' },
        @{ rx = '(^|/)\.vscode/settings\.json$'; why = 'workspace settings are governed (read-only skills setting)' },
        @{ rx = '(^|/)docs/integrations/[^/]+/lld/'; why = 'the LLD is input and immutable to the agent (D11) - put questions in questions.md' },
        @{ rx = '(^|/)docs/integrations/[^/]+/reconciliation\.md$'; why = 'reconciliation.md is written by tools/reconcile/Invoke-DecisionReconciliation.ps1 only' },
        @{ rx = '(^|/)docs/integrations/[^/]+/approvals\.json$'; why = 'gate approvals are recorded by a person (Set-GateApproval.ps1 / decisions.md)' },
        @{ rx = '(^|/)docs/integrations/[^/]+/memory/'; why = 'LLD memory is append-only: write entries with governance-decision-log/scripts/Add-MemoryEntry.ps1 (facts stay proposed until a person activates them)' },
        @{ rx = '(^|/)\.ledger/'; why = 'the ledger is written by hooks only' }
    )
    if ($central) {
        # central repo: sources are edited here (PR + CODEOWNERS + CI); still protect generated / audit files
        $governed = @(
            @{ rx = '(^|/)skills-manifest\.json$'; why = 'regenerate with tools/build/New-SkillsManifest.ps1, do not hand-edit' },
            @{ rx = '(^|/)skills/[^/]+/SKILL\.md$'; why = 'SKILL.md is rendered from assets/rules.json - edit rules.json and run tools/governance/ConvertTo-SkillMd.ps1' },
            @{ rx = '(^|/)skills/[^/]+/references/(decision-tables|templates|examples|notes|tests)\.md$'; why = 'generated reference file - edit assets/rules.json and re-render' },
            @{ rx = '(^|/)\.ledger/'; why = 'the ledger is written by hooks only' }
        )
    }
    $decisionsRx = '(^|/)docs/integrations/[^/]+/decisions\.md$'
    $approvalRx = '(?im)^[ \t]*-[ \t]*(status:[ \t]*(approved|rejected|superseded)\b|approved-by:[ \t]*[^\s#]|approved-on:[ \t]*[^\s#])'

    # ---- shell commands ----
    if (Test-ShellTool $tool) {
        $cmd = $text
        $danger = @(
            @{ rx = '(?i)\bgit\s+push\b'; why = 'pushing is done through the PR flow by a person' },
            @{ rx = '(?i)\bgit\s+commit\b[^\n]*--no-' + 'verify\b'; why = 'commit hooks must not be skipped' },
            @{ rx = '(?i)\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s|restore\s+--source)'; why = 'destructive git command' },
            @{ rx = '(?i)-Execution' + 'Policy\s+(Bypass|Unrestricted)|Set-Execution' + 'Policy'; why = 'execution policy must not be changed' },
            @{ rx = '(?i)\b(Invoke-' + 'Expression|ie' + 'x)\b'; why = 'dynamic code execution is not allowed' },
            @{ rx = '(?i)\.Download' + '(String|File)\s*\(|\b(curl|wget|Invoke-WebRequest|iwr)\b[^\n|]*\|\s*(ba|z)?sh\b|\|\s*(pwsh|powershell)\b'; why = 'download-and-execute is not allowed' },
            @{ rx = '(?i)\brm\s+-[a-z]*r[a-z]*f?\s+(/|~|\*|\.)(\s|$)'; why = 'recursive delete of a root folder' },
            @{ rx = '(?i)\baz\s+[a-z -]*\b(delete|purge)\b|--mode\s+Complete\b'; why = 'destructive Azure operations are run by a person through the pipeline' },
            @{ rx = '(?i)\b(attrib\s+-r|icacls|chmod|takeown)\b[^\n]*(\.github|docs[\\/]integrations)'; why = 'changing permissions on governed files' },
            @{ rx = '(?i)\b(Set-GateApproval|Approve-AssumedDefaults)\.ps1\b'; why = 'gate approvals and assumed-default sign-offs are run by a person, never by the agent' }
        )
        foreach ($d in $danger) { if ($cmd -match $d.rx) { Deny "Blocked command: $($d.why)." } }

        $writeVerb = '(?i)\b(Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|WriteAll(Text|Bytes|Lines)|AppendAll(Text|Lines)|rm|mv|cp|del|erase|ren|rmdir|rd|tee|touch|truncate|sed\s+-i|perl\s+-pi|git\s+(mv|rm|checkout|restore|apply|am))\b'
        $redirectTo = '(?<![0-9&])>{1,2}\s*["'']?(?<t>[^\s&|;]+)'
        $allowScripts = '(?i)(Add-DecisionEntry|Invoke-DecisionReconciliation)\.ps1'
        $norm = $cmd.Replace('\', '/')
        $stripped = [regex]::Replace($norm, '(?i)[^\s"'']*(Add-DecisionEntry|Invoke-DecisionReconciliation|Add-MemoryEntry|Get-IntegrationMemory)\.ps1', ' ')
        $targets = New-Object System.Collections.Generic.List[string]
        foreach ($m in [regex]::Matches($stripped, $redirectTo)) { $targets.Add($m.Groups['t'].Value) }
        $hasVerb = $stripped -match $writeVerb
        foreach ($g in ($governed + @(@{ rx = $decisionsRx; why = 'append decisions with Add-DecisionEntry.ps1; approvals are written by a person' }))) {
            $loose = $g.rx -replace '\(\^\|/\)', '(^|[/\s"''=])' -replace '\$$', '(?=$$|[\s"'';|&)])'
            foreach ($t in $targets) { if ($t -match $g.rx) { Deny "Blocked: redirect into a governed file ($t): $($g.why)." } }
            if ($hasVerb -and $stripped -match $loose) { Deny "Blocked: the command changes a governed path: $($g.why). Read files freely; write only outside governed paths." }
        }
        if ($cmd -match $allowScripts -and $cmd -match '(?i)-Status\s+(approved|rejected)|-Approved(By|On)\b') { Deny 'Blocked: approvals are written by a person editing decisions.md, never by the agent.' }
        exit 0
    }

    # ---- file-writing tools ----
    $paths = @(Get-ToolPaths $targs | ForEach-Object { ConvertTo-RepoPath $_ $root } | Where-Object { $_ })
    foreach ($p in $paths) {
        foreach ($g in $governed) { if ($p -match $g.rx) { Deny "Blocked edit of '$p': $($g.why)." } }
        if ($p -match $decisionsRx -and $text -match $approvalRx) {
            Deny "Blocked: the agent may only append 'status: proposed' entries to $p. Approval (status approved/rejected, approved-by, approved-on) is written by a person in the file or the PR."
        }
    }
    exit 0
}
catch {
    Deny "Guard error (failing closed): $($_.Exception.Message)"
}

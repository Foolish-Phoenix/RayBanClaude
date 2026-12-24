<#
  Start RayBan Claude: Claude Code with the channel + dashboard in the browser.
  Normally just double-click start.cmd.

  Claude picks up where you left off last time (claude --continue) –
  so it still knows what you talked about through the glasses. -Neu starts fresh.
#>
param([switch]$Neu)
Set-Location -Path $PSScriptRoot
# Find freshly installed tools even if Windows has not reloaded the PATH yet
$env:Path = "$env:USERPROFILE\.bun\bin;$env:USERPROFILE\.local\bin;$env:Path"
# Balaur's tools (reply …) loaded from the start – with tool search Claude has to look reply up before every answer
$env:ENABLE_TOOL_SEARCH = 'false'
$Port = if ($env:RAYBANCLAUDE_PORT) { $env:RAYBANCLAUDE_PORT } else { 18790 }

if (-not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Write-Host "Claude Code is missing – please run setup.ps1 first." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}
if (-not (Test-Path "channel\node_modules")) {
    Write-Host "Dependencies are missing – please run setup.ps1 first." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

# Open the dashboard as soon as the channel is running (Claude Code starts it a few seconds after launch)
Start-Job -ArgumentList $Port -ScriptBlock {
    param($Port)
    for ($i = 0; $i -lt 90; $i++) {
        try {
            Invoke-WebRequest -Uri "http://localhost:$Port/health" -UseBasicParsing -TimeoutSec 2 | Out-Null
            Start-Process "http://localhost:$Port"
            return
        } catch { Start-Sleep -Seconds 1 }
    }
} | Out-Null

Write-Host "◉ RayBan Claude is starting … the dashboard will open in your browser shortly." -ForegroundColor DarkYellow
Write-Host "  Replies, photos, phone actions and memory are pre-approved; you approve other tools on your phone." -ForegroundColor Gray

# Earlier glasses session in this folder? Then continue there (Claude Code stores it under ~/.claude/projects)
$sessionDir = Join-Path $env:USERPROFILE (".claude\projects\" + ($PSScriptRoot -replace '[^A-Za-z0-9]', '-'))
$resume = @()
if (-not $Neu -and (Test-Path (Join-Path $sessionDir '*.jsonl'))) {
    $resume = @('--continue')
    Write-Host "  Resuming the last conversation (new conversation: Start menu → RayBan Claude → New conversation, or start.cmd -Neu)." -ForegroundColor Gray
}

# Only RayBan Claude's own tools are pre-approved – everything else still asks
# (on request, right on the phone via permission relay). Calls, messages and navigation
# are always confirmed by the user on the iPhone anyway.
# Spoken answers should come fast: a quick model at low effort. Override with the environment variables
# RAYBANCLAUDE_MODEL / RAYBANCLAUDE_EFFORT (e.g. opus / high); set one to "none" for Claude Code's own default.
$speed = @()
$model = if ($null -ne $env:RAYBANCLAUDE_MODEL) { $env:RAYBANCLAUDE_MODEL } else { 'sonnet' }
$effort = if ($null -ne $env:RAYBANCLAUDE_EFFORT) { $env:RAYBANCLAUDE_EFFORT } else { 'low' }
if ($model -and $model -ne 'none') { $speed += @('--model', $model) }
if ($effort -and $effort -ne 'none') { $speed += @('--effort', $effort) }
# Thinking is what made answers slow: off unless RAYBANCLAUDE_THINKING=on.
$thinking = if ($env:RAYBANCLAUDE_THINKING -eq 'on') { 'on' } else { 'off' }
if ($thinking -ne 'on') { $speed += @('--settings', (Join-Path $PSScriptRoot 'no-thinking.json')) }
Write-Host "  Model: $model · effort: $effort · thinking: $thinking" -ForegroundColor Gray
# Reading the glasses photo and the note/list tools never wait for an approval on the phone; Home Assistant control still asks
$allowed = @(
    'mcp__raybanclaude__code_project', 'mcp__raybanclaude__code_post', 'mcp__raybanclaude__code_compact', 'mcp__raybanclaude__code_thread_read',
    'Read(~/Balaur Projects/**)', 'Edit(~/Balaur Projects/**)',
    'mcp__raybanclaude__reply', 'mcp__raybanclaude__edit_message', 'mcp__raybanclaude__request_photo',
    'mcp__raybanclaude__phone_action', 'mcp__raybanclaude__remember', 'mcp__raybanclaude__forget',
    'mcp__raybanclaude__note_save', 'mcp__raybanclaude__notes_list', 'mcp__raybanclaude__note_read', 'mcp__raybanclaude__books_list',
    'mcp__raybanclaude__list_items', 'mcp__raybanclaude__list_add', 'mcp__raybanclaude__list_check', 'mcp__raybanclaude__list_remove',
    'mcp__raybanclaude__home_find',
    # Google Docs from a photo: creating a file in the claude.ai Google Drive connector needs no approval
    'mcp__claude_ai_Google_Drive__create_file',
    # Photo edits: only Balaur's own photos, ImageMagick / Real-ESRGAN run by the tool itself
    'mcp__raybanclaude__photo_edit',
    # Saved conversations: storing a summary Balaur wrote of a long conversation
    'mcp__raybanclaude__conversation_summary',
    'Read(~/.claude/channels/raybanclaude/inbox/**)', 'Read(~/.claude/channels/raybanclaude/handbook.md)'
)
claude @resume @speed --dangerously-load-development-channels server:raybanclaude --allowedTools @allowed

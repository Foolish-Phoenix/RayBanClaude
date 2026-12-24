# Balaur - OmniVoice on this PC, the voice Lyra reads audiobooks with (docs/AUDIOBOOKS.md).
# Needs Docker Desktop with the graphics card (chatterbox-setup.ps1 sets that up). Run in PowerShell as administrator:
#   powershell -ExecutionPolicy Bypass -File omnivoice-setup.ps1
# Every step it already did is skipped, so it is safe to run again.

param(
  [string]$Server = '192.168.1.190',            # the Balaur server - the only machine let in
  [string]$Dir = 'E:\Balaur\omnivoice',          # never C: - the user keeps C: free
  [int]$Port = 4124,
  [string]$Branch = 'claude/affectionate-mendel-kv55w9',
  [string]$Model = '',                           # a retrained model from E:\Balaur\lyra-training\merged (setup-training.ps1 -Stage merge)
  [string]$Training = 'E:\Balaur\lyra-training'
)
$ErrorActionPreference = 'Stop'
$RuleName = 'OmniVoice for Balaur'
$Raw = "https://raw.githubusercontent.com/Foolish-Phoenix/RayBanClaude/$Branch/omnivoice"

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Stop-With([string]$Text) { Write-Host "`n$Text" -ForegroundColor Yellow; exit 1 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Stop-With 'Open PowerShell with "Run as administrator" and run this again.' }

Step 'Docker'
$ErrorActionPreference = 'Continue'
docker info *> $null
if ($LASTEXITCODE -ne 0) { Stop-With 'Docker is not running - open Docker Desktop, wait for "Engine running", then run this again. (No Docker yet? Run chatterbox-setup.ps1 first.)' }
nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv,noheader
# A running OmniVoice from an earlier run holds its own model on the card - stop it first, the rebuild starts it again
docker stop balaur-omnivoice *> $null
Start-Sleep -Seconds 3
$free = [int](nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits | Select-Object -First 1)
if ($free -lt 3000) {
  Stop-With "Only $free MiB of the graphics card's memory is free - OmniVoice needs about 3 GB. Stop Chatterbox first (docker stop chatterbox-tts-api-uv-gpu), then run this again. Start it later with: docker start chatterbox-tts-api-uv-gpu"
}

Step 'OmniVoice files'
New-Item -ItemType Directory -Force -Path $Dir, (Join-Path $Dir 'data') | Out-Null
foreach ($f in 'server.py', 'Dockerfile', 'docker-compose.yml') {
  Invoke-WebRequest "$Raw/$f" -OutFile (Join-Path $Dir $f) -UseBasicParsing
}
Set-Location $Dir

if ($Model) {
  Step "Retrained model: $Model"
  if ($Model -notmatch '^[a-z0-9-]{1,40}$') { Stop-With 'The model name may only have lower-case letters, digits and dashes.' }
  $merged = Join-Path $Training "merged\$Model"
  if (-not (Test-Path (Join-Path $merged 'config.json'))) { Stop-With "No merged model at $merged - run setup-training.ps1 -Stage merge first." }
  $target = Join-Path $Dir "data\models\$Model"
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  Copy-Item -Recurse -Force (Join-Path $merged '*') $target
  Set-Content -Path (Join-Path $Dir '.env') -Value "OMNIVOICE_MODEL=/data/models/$Model" -Encoding ascii
  Write-Host "OmniVoice will read with $Model. Back to the original: delete $Dir\.env and run this again."
}

# The voice bank (setup-training.ps1 -Stage voicebank): its voices beside Lyra's as bank-<id>, and its list, so the
# Balaur server can cast a book's characters from it. Without a bank every character is read by Lyra.
$bank = Join-Path $Training 'voicebank'
if (Test-Path (Join-Path $bank 'voicebank.json')) {
  Step 'Voice bank for characters'
  $voices = Join-Path $Dir 'data\voices'
  New-Item -ItemType Directory -Force -Path $voices | Out-Null
  Get-ChildItem (Join-Path $bank 'prompts') -Filter '*.pt' | Where-Object { $_.BaseName -match '^[mf]\d{2}$' } |
    ForEach-Object { Copy-Item -Force $_.FullName (Join-Path $voices "bank-$($_.BaseName).pt") }
  Copy-Item -Force (Join-Path $bank 'voicebank.json') (Join-Path $Dir 'data\voicebank.json')
  Write-Host "$((Get-ChildItem $voices -Filter 'bank-*.pt').Count) bank voices ready for characters."
} else {
  Write-Host "`nNo voice bank at $bank yet - characters are read by Lyra (setup-training.ps1 -Stage voicebank makes one)."
}

Step 'Building and starting OmniVoice (the first build downloads a few GB)'
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Stop-With 'Starting OmniVoice failed - send Claude the lines above.' }

Step 'Firewall (only the Balaur server may connect)'
if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -RemoteAddress $Server -Action Allow | Out-Null
}
Write-Host "Port $Port open to $Server only"

Step 'Waiting for the voice model (the first start downloads it - this can take 10-20 minutes)'
$deadline = (Get-Date).AddMinutes(40)
$status = ''
while ($status -ne 'ready' -and (Get-Date) -lt $deadline) {
  try { $status = (Invoke-RestMethod "http://localhost:$Port/health" -TimeoutSec 10).status } catch { $status = '' }
  if ($status -eq 'failed') { Stop-With 'The model failed to load - send Claude the output of: docker logs balaur-omnivoice' }
  if ($status -ne 'ready') { Write-Host '.' -NoNewline; Start-Sleep -Seconds 20 }
}
if ($status -ne 'ready') { Stop-With 'The voice model is not ready yet. Check: docker logs balaur-omnivoice, or run this again later.' }
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader

Write-Host "`nDone. OmniVoice is running. Within 10 minutes the Balaur server puts Lyra's clip in and reads books with it." -ForegroundColor Green

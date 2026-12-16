# Balaur – Chatterbox on this PC, the voice Lyra reads audiobooks with (docs/AUDIOBOOKS.md).
# Run in PowerShell as administrator. It stops after installing Docker Desktop: restart the PC, open Docker Desktop
# once, then run it again – every step it already did is skipped.
#   powershell -ExecutionPolicy Bypass -File chatterbox-setup.ps1

param(
  [string]$Server = '192.168.1.190',          # the Balaur server – the only machine let in
  [string]$Dir = 'E:\Balaur\chatterbox-tts-api',   # never C: – the user keeps C: free
  [int]$Port = 4123
)
$ErrorActionPreference = 'Stop'
$Compose = 'docker/docker-compose.uv.gpu.yml'
$RuleName = 'Chatterbox for Balaur'

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Stop-With([string]$Text) { Write-Host "`n$Text" -ForegroundColor Yellow; exit 1 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Stop-With 'Open PowerShell with "Run as administrator" and run this again.' }

Step 'Graphics card'
if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) { Stop-With 'No NVIDIA driver found – install it from the NVIDIA app or nvidia.com/drivers, then run this again.' }
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader

Step 'Git'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
  $env:Path += ';C:\Program Files\Git\cmd'
}
git --version

Step 'Docker Desktop'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  winget install --id Docker.DockerDesktop -e --accept-source-agreements --accept-package-agreements
  Stop-With 'Docker Desktop is installed. Restart the PC, open Docker Desktop (accept the terms, skip sign-in, tick Settings > General > "Start Docker Desktop when you sign in"), wait for "Engine running", then run this script again.'
}
$ErrorActionPreference = 'Continue'
docker info *> $null
if ($LASTEXITCODE -ne 0) { Stop-With 'Docker is not running – open Docker Desktop, wait for "Engine running", then run this again.' }

$dockerDisk = Join-Path $env:LOCALAPPDATA 'Docker\wsl'
if (Test-Path (Join-Path $dockerDisk 'disk\docker_data.vhdx')) {
  Write-Host 'Warning: Docker storage seems to be on C:. In Docker Desktop: Settings > Resources > Advanced > Disk image location > E:\Docker > Apply & restart.' -ForegroundColor Yellow
}

Step 'Graphics card inside Docker'
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi -L
if ($LASTEXITCODE -ne 0) { Stop-With 'Docker cannot see the graphics card – update the NVIDIA driver and Docker Desktop, then run this again.' }

Step 'Chatterbox'
if (-not (Test-Path $Dir)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $Dir) | Out-Null
  git clone https://github.com/travisvn/chatterbox-tts-api $Dir
  if ($LASTEXITCODE -ne 0) { Stop-With 'Downloading Chatterbox failed – check the internet connection and run this again.' }
}
Set-Location $Dir
if (-not (Test-Path .env)) {
  # English model only (books are English); everything else as Chatterbox ships it
  (Get-Content .env.example) -replace '^USE_MULTILINGUAL_MODEL=.*', 'USE_MULTILINGUAL_MODEL=false' | Set-Content .env
}
docker compose -f $Compose up -d
if ($LASTEXITCODE -ne 0) { Stop-With 'Starting Chatterbox failed – send Claude the lines above.' }
# Newer setuptools has no pkg_resources: Chatterbox's watermark module then loads as None and the model fails to start
# ("'NoneType' object is not callable"). Pin it inside the container, then restart so the model loads.
docker exec chatterbox-tts-api-uv-gpu uv pip install --python /app/.venv/bin/python "setuptools<81"
docker restart chatterbox-tts-api-uv-gpu | Out-Null
# Start again by itself after a restart (once Docker Desktop is up)
$ids = docker compose -f $Compose ps -q
$ids | ForEach-Object { docker update --restart unless-stopped $_ | Out-Null }

Step 'Firewall (only the Balaur server may connect)'
if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -RemoteAddress $Server -Action Allow | Out-Null
}
Write-Host "Port $Port open to $Server only"

Step 'Waiting for the voice model (the first start downloads it - this can take 10-20 minutes)'
# The server answers before its model is loaded, so wait for a real test line, saved on E: next to Chatterbox
$body = '{"input":"Whoa! Hello, I am Lyra. This is my new voice.","exaggeration":0.6,"cfg_weight":0.4}'
$out = Join-Path (Split-Path $Dir) 'lyra-test.wav'
$deadline = (Get-Date).AddMinutes(40)
$ready = $false
while (-not $ready -and (Get-Date) -lt $deadline) {
  try {
    Invoke-WebRequest "http://localhost:$Port/v1/audio/speech" -Method Post -ContentType 'application/json' -Body $body -OutFile $out -UseBasicParsing -TimeoutSec 120 -ErrorAction Stop
    $ready = $true
  } catch {
    Write-Host '.' -NoNewline
    Start-Sleep -Seconds 20
  }
}
if (-not $ready) { Stop-With 'The voice model is not ready yet. Check Docker Desktop > Containers > chatterbox-tts-api-uv-gpu > Logs, or run this again later.' }

Write-Host "`nDone. Chatterbox is running. Test audio: $out" -ForegroundColor Green
Start-Process $out

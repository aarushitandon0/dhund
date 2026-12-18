#requires -Version 5.1
<#
  One-command local demo for Dhundh (Windows PowerShell 5.1).

  Checks Docker, builds the local data and the SAM app, starts `sam local`
  on port 3001 in its own window, waits for /health runtime "sam-local",
  warms up /plan for Delhi and Lucknow, starts Vite (strictPort) on 5173
  (or 4173 if 5173 is taken) and opens /app in the browser.

  VITE_API_URL is set only for the Vite process this script starts.
  This script only ever stops processes it started itself.
#>
[CmdletBinding()]
param(
  [int]$ApiPort = 3001,
  [int[]]$VitePorts = @(5173, 4173),
  [string]$BuildDir = '.aws-sam/build'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $Root

$ApiUrl = "http://127.0.0.1:$ApiPort"
$HealthUrl = "$ApiUrl/health"
$RootEsc = $Root.Replace("'", "''")

function Write-Step([string]$Message) {
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Stop-WithError([string]$Message) {
  Write-Host ""
  Write-Host "ERROR: $Message" -ForegroundColor Red
  exit 1
}

function Test-PortListening([int]$Port) {
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop
    if ($conn) { return $true }
    return $false
  } catch {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
      $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
      $ok = $iar.AsyncWaitHandle.WaitOne(300, $false)
      if ($ok -and $client.Connected) {
        $client.EndConnect($iar)
        return $true
      }
      return $false
    } catch {
      return $false
    } finally {
      $client.Close()
    }
  }
}

function Get-PortOwner([int]$Port) {
  try {
    $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($c) {
      $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
      if ($p) { return "$($p.ProcessName) (PID $($p.Id))" }
      return "PID $($c.OwningProcess)"
    }
  } catch { }
  return 'an unknown process'
}

function Get-ApiHealth {
  try {
    return Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 5 -ErrorAction Stop
  } catch {
    return $null
  }
}

function Test-IsDhundh($Health) {
  if ($null -eq $Health) { return $false }
  $names = @($Health.PSObject.Properties | ForEach-Object { $_.Name })
  return ($names -contains 'ok' -and $names -contains 'cities_loaded')
}

function Invoke-PlanWarmup([string]$CityId) {
  $citiesResponse = Invoke-RestMethod -Uri "$ApiUrl/cities" -Method Get -TimeoutSec 60 -ErrorAction Stop
  $city = @($citiesResponse.cities) | Where-Object { $_.id -eq $CityId } | Select-Object -First 1
  if ($null -eq $city) { throw "city '$CityId' was not listed by /cities" }
  $pickupName = $city.default_trip.pickup
  $dropName = $city.default_trip.drop
  $pickup = @($city.presets) | Where-Object { $_.name -eq $pickupName } | Select-Object -First 1
  $drop = @($city.presets) | Where-Object { $_.name -eq $dropName } | Select-Object -First 1
  if ($null -eq $pickup -or $null -eq $drop) {
    throw "default trip presets for '$CityId' were not found in /cities"
  }
  $payload = @{
    city       = $CityId
    pickup     = @{ lat = $pickup.lat; lon = $pickup.lon }
    drop       = @{ lat = $drop.lat; lon = $drop.lon }
    definition = 'B'
  } | ConvertTo-Json -Depth 5 -Compress
  $plan = Invoke-RestMethod -Uri "$ApiUrl/plan" -Method Post -ContentType 'application/json' -Body $payload -TimeoutSec 180 -ErrorAction Stop
  Write-Host "   warmed $CityId ($pickupName -> $dropName): fastest $($plan.fastest.minutes) min"
}

# ---- 1. prerequisites ------------------------------------------------------
Write-Step 'Checking Docker and local tools'
foreach ($tool in @('docker', 'sam', 'python', 'npm')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Stop-WithError "'$tool' was not found on PATH. Install it and open a new PowerShell window."
  }
}

$dockerVersion = $null
try {
  $dockerVersion = & docker version --format '{{.Server.Version}}' 2>$null
} catch {
  $dockerVersion = $null
}
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($dockerVersion)) {
  Stop-WithError 'Docker is not running. Start Docker Desktop, wait until it says Running, then run this script again.'
}
Write-Host "   Docker Server $dockerVersion"

# ---- 1b. DynamoDB Local for rider reports ----------------------------------
$DdbName = 'dhundh-dynamodb-local'
$DdbPort = 8000
Write-Step "Starting DynamoDB Local (port $DdbPort)"
$ddbState = & docker ps -a --filter "name=^/${DdbName}$" --format '{{.State}}' 2>$null
if ($ddbState -eq 'running') {
  Write-Host "   reusing container $DdbName"
} elseif ($ddbState) {
  & docker start $DdbName | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError "Could not start the existing DynamoDB Local container '$DdbName'."
  }
  Write-Host "   started container $DdbName"
} elseif (Test-PortListening $DdbPort) {
  Write-Host "   port $DdbPort is already listening; reusing it"
} else {
  & docker run -d --name $DdbName -p "${DdbPort}:8000" amazon/dynamodb-local | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError "Could not start DynamoDB Local (amazon/dynamodb-local). Is Docker Desktop running?"
  }
  Write-Host "   started container $DdbName"
}
$ddbDeadline = (Get-Date).AddSeconds(60)
$ddbReady = $false
while ((Get-Date) -lt $ddbDeadline) {
  if (Test-PortListening $DdbPort) { $ddbReady = $true; break }
  Start-Sleep -Milliseconds 500
}
if (-not $ddbReady) {
  Stop-WithError "DynamoDB Local did not start listening on port $DdbPort within 60 seconds."
}
& python backend/scripts/create_local_reports_table.py
if ($LASTEXITCODE -ne 0) {
  Stop-WithError "Could not create the local reports table in DynamoDB Local."
}

# ---- 2. port 3001: start SAM, or reuse an existing Dhundh API --------------
$samProc = $null
$reuseSam = $false
if (Test-PortListening $ApiPort) {
  $health = Get-ApiHealth
  if (Test-IsDhundh $health) {
    $runtime = if ($health.runtime) { $health.runtime } else { 'unknown runtime' }
    $currentBuild = ''
    try {
      $currentBuild = [string]((& python backend/scripts/print_build_id.py) | Select-Object -First 1)
      if ($currentBuild) { $currentBuild = $currentBuild.Trim() }
    } catch { $currentBuild = '' }
    $existingBuild = if ($health.build_id) { [string]$health.build_id } else { '' }
    if (-not $currentBuild -or $existingBuild -ne $currentBuild) {
      $shown = if ($existingBuild) { $existingBuild } else { 'no build id' }
      Stop-WithError "Port $ApiPort is running an older Dhundh API ($shown; current code is $currentBuild) in $(Get-PortOwner $ApiPort). Close that window or stop that process, then run this script again."
    }
    Write-Step "Port $ApiPort already has Dhundh running ($runtime, build $existingBuild); reusing it"
    $features = @($health.features)
    if ($features -notcontains 'reports') {
      Write-Host '   note: that API was started before the reports setup; restart it to enable reports' -ForegroundColor Yellow
    }
    $reuseSam = $true
  } else {
    Stop-WithError "Port $ApiPort is already in use by $(Get-PortOwner $ApiPort), which is not Dhundh. Free port $ApiPort (or close that program), then run this script again."
  }
}

if (-not $reuseSam) {
  Write-Step 'Building local data'
  & python backend/scripts/build_local.py
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError "python backend/scripts/build_local.py failed (exit code $LASTEXITCODE)."
  }

  Write-Step 'Building the SAM app'
  & sam build -t backend/template.local.yaml --build-dir $BuildDir
  if ($LASTEXITCODE -ne 0) {
    Stop-WithError "sam build failed (exit code $LASTEXITCODE)."
  }

  $TemplatePath = (Join-Path $BuildDir 'template.yaml').Replace('\', '/')
  Write-Step "Starting sam local on port $ApiPort in its own window"
  $samCommand = "Set-Location -LiteralPath '$RootEsc'; sam local start-api -t '$TemplatePath' --warm-containers EAGER --port $ApiPort"
  $samProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $samCommand) -WorkingDirectory $Root -PassThru
  Write-Host "   sam local window PID $($samProc.Id)"

  Write-Step 'Waiting for /health to report runtime "sam-local" (up to 3 minutes)'
  $deadline = (Get-Date).AddMinutes(3)
  $ready = $false
  while ((Get-Date) -lt $deadline) {
    if ($samProc.HasExited) {
      Stop-WithError "sam local exited before the API became ready (exit code $($samProc.ExitCode)). See the sam local window for the error."
    }
    $health = Get-ApiHealth
    if ((Test-IsDhundh $health) -and $health.runtime -eq 'sam-local') {
      $ready = $true
      break
    }
    Start-Sleep -Seconds 3
  }
  if (-not $ready) {
    if ($samProc -and -not $samProc.HasExited) {
      Write-Host "   Stopping the sam local window this script started (PID $($samProc.Id))" -ForegroundColor Yellow
      & taskkill /PID $samProc.Id /T /F | Out-Null
    }
    Stop-WithError "The API did not answer /health with runtime 'sam-local' within 3 minutes. Check the sam local window: Docker Desktop must be running, and the first start can take a minute."
  }
  Write-Host '   API is ready (sam-local)'
}

# ---- 3. warm up /plan for Delhi and Lucknow --------------------------------
Write-Step 'Warming up /plan for Delhi and Lucknow'
foreach ($cityId in @('delhi', 'lucknow')) {
  try {
    Invoke-PlanWarmup $cityId
  } catch {
    Write-Host "   Warning: warm-up for $cityId failed: $($_.Exception.Message)" -ForegroundColor Yellow
  }
}

# ---- 4. pick a Vite port (strictPort) --------------------------------------
$vitePort = $null
foreach ($candidate in $VitePorts) {
  if (-not (Test-PortListening $candidate)) {
    $vitePort = $candidate
    break
  }
  Write-Host "   Port $candidate is in use by $(Get-PortOwner $candidate)"
}
if ($null -eq $vitePort) {
  $portList = ($VitePorts | ForEach-Object { "$_" }) -join ' and '
  Stop-WithError "Ports $portList are all in use. Free one of them, then run this script again."
}

Write-Step "Starting Vite on port $vitePort (strictPort) in its own window"
$viteCommand = "Set-Location -LiteralPath '$RootEsc'; `$env:VITE_API_URL = '$ApiUrl'; npm run dev -- --port $vitePort --strictPort --bypass-lock"
$viteProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit', '-Command', $viteCommand) -WorkingDirectory $Root -PassThru
Write-Host "   Vite window PID $($viteProc.Id)"

$viteUrl = "http://localhost:$vitePort"
$deadline = (Get-Date).AddSeconds(60)
$viteReady = $false
while ((Get-Date) -lt $deadline) {
  if ($viteProc.HasExited) { break }
  try {
    $res = Invoke-WebRequest -Uri "$viteUrl/" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    if ($res.StatusCode -eq 200) {
      $viteReady = $true
      break
    }
  } catch { }
  Start-Sleep -Milliseconds 700
}
if (-not $viteReady) {
  if ($viteProc -and -not $viteProc.HasExited) {
    Write-Host "   Stopping the Vite window this script started (PID $($viteProc.Id))" -ForegroundColor Yellow
    & taskkill /PID $viteProc.Id /T /F | Out-Null
  }
  Stop-WithError "Vite did not start on port $vitePort with strictPort. See the Vite window for the error."
}

# ---- 5. open /app ----------------------------------------------------------
Write-Step "Opening $viteUrl/app"
Start-Process "$viteUrl/app"

Write-Host ""
Write-Host 'Dhundh is running:' -ForegroundColor Green
Write-Host "  App:  $viteUrl/app"
Write-Host "  API:  $ApiUrl"
if ($samProc) { Write-Host "  sam local window PID: $($samProc.Id)" } else { Write-Host "  sam local: reusing the API already on port $ApiPort" }
Write-Host "  Vite window PID:      $($viteProc.Id)"
Write-Host 'Stop each server with Ctrl+C in its own window (or close that window).'

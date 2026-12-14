# Starts the Sugar Rush server in the background if it is not already running.
# Runs at Windows login (Startup folder entry) and from the desktop and Start Menu shortcuts
# (with -Open); both are created by scripts/Install-Sugar-Rush.ps1.
# Pass -Open to also open the app in the default browser.
param([switch]$Open)
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $projectRoot 'server'
$publicDir = Join-Path $projectRoot 'web\build'
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$logPath = Join-Path $dataRoot 'server.log'
# Fixed port so the desktop link always points at the same address (3000 is left to the dev server)
$port = if ($env:PORT) { [int]$env:PORT } else { 3080 }
$url = "http://localhost:$port"

function Show-Error([string]$message) {
	Add-Type -AssemblyName System.Windows.Forms
	[System.Windows.Forms.MessageBox]::Show($message, 'Sugar Rush', 'OK', 'Error') | Out-Null
	exit 1
}

# True when the port serves the Sugar Rush web app (not just the API, e.g. a dev server without a build)
function Test-SugarRush([int]$port) {
	try {
		$response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/" -TimeoutSec 2
		return $response.StatusCode -eq 200 -and $response.Content -match '<!doctype html' -and $response.Content -match 'manifest.webmanifest'
	} catch {
		return $false
	}
}

function Test-PortInUse([int]$port) {
	$client = New-Object System.Net.Sockets.TcpClient
	try {
		$client.Connect('127.0.0.1', $port)
		return $true
	} catch {
		return $false
	} finally {
		$client.Close()
	}
}

# A server started before the code or build last changed still runs the old code against the new
# web build (e.g. after a git pull and rebuild), so the API rejects what the page sends. Stop it so
# it restarts below with the current code.
function Stop-StaleServer([int]$port) {
	$conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
	if (-not $conn) { return }
	$proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
	if (-not $proc -or $proc.ProcessName -ne 'node') { return }
	$files = @(Get-ChildItem -Path (Join-Path $serverDir 'src') -Recurse -File) + @(Get-Item (Join-Path $publicDir 'index.html') -ErrorAction SilentlyContinue)
	$newest = ($files | Measure-Object -Property LastWriteTime -Maximum).Maximum
	if ($newest -and $proc.StartTime -lt $newest) {
		Stop-Process -Id $proc.Id -Force
		for ($attempt = 0; $attempt -lt 20 -and (Test-PortInUse $port); $attempt++) { Start-Sleep -Milliseconds 250 }
	}
}

if (Test-SugarRush $port) { Stop-StaleServer $port }

if (-not (Test-SugarRush $port)) {
	if (Test-PortInUse $port) {
		Show-Error "Port $port is used by another program, so Sugar Rush cannot start. Close that program and sign in again, or set the PORT environment variable and run Install-Windows.cmd again."
	}
	if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
		Show-Error 'Node.js was not found. Install Node 24 from https://nodejs.org and run Install-Windows.cmd again.'
	}
	if (-not (Test-Path (Join-Path $publicDir 'index.html'))) {
		Show-Error 'Sugar Rush is not built yet. Double-click Install-Windows.cmd in the Sugar Rush folder first.'
	}

	New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
	$env:NODE_ENV = 'production'
	$env:HOST = '127.0.0.1'
	$env:PORT = "$port"
	$env:CANDY_DB = Join-Path $dataRoot 'candy.db'
	$env:CANDY_PUBLIC = $publicDir
	if (-not $env:TZ_APP) {
		# The local IANA timezone decides when a new day starts for the jar, streaks and the time log
		$env:TZ_APP = (& node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone').Trim()
	}

	Start-Process -FilePath $env:ComSpec -ArgumentList '/c', "node src\index.ts > `"$logPath`" 2>&1" -WorkingDirectory $serverDir -WindowStyle Hidden

	$ready = $false
	for ($attempt = 0; $attempt -lt 60; $attempt++) {
		if (Test-SugarRush $port) {
			$ready = $true
			break
		}
		Start-Sleep -Milliseconds 500
	}
	if (-not $ready) {
		Show-Error "Sugar Rush did not start on port $port. Log: $logPath"
	}
}

if ($Open) { Start-Process $url }

# Starts the Sugar Rush server (if it is not already running) and opens it in an app window.
# Used by the desktop shortcut that scripts/Install-Sugar-Rush.ps1 creates.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $projectRoot 'server'
$publicDir = Join-Path $projectRoot 'web\build'
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$logPath = Join-Path $dataRoot 'server.log'
$port = if ($env:PORT) { $env:PORT } else { '3000' }
$appUrl = "http://127.0.0.1:$port"
$healthUrl = "$appUrl/api/health"

function Show-Error([string]$message) {
	Add-Type -AssemblyName System.Windows.Forms
	[System.Windows.Forms.MessageBox]::Show($message, 'Sugar Rush', 'OK', 'Error') | Out-Null
	exit 1
}

function Test-Endpoint([string]$url) {
	try {
		$response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
		return $response.StatusCode -eq 200
	} catch {
		return $false
	}
}

if (-not (Test-Endpoint $healthUrl)) {
	if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
		Show-Error 'Node.js was not found. Install Node 24 from https://nodejs.org and run Install-Windows.cmd again.'
	}
	if (-not (Test-Path (Join-Path $publicDir 'index.html'))) {
		Show-Error 'Sugar Rush is not built yet. Double-click Install-Windows.cmd in the Sugar Rush folder first.'
	}

	New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
	$env:NODE_ENV = 'production'
	$env:HOST = '127.0.0.1'
	$env:PORT = $port
	$env:CANDY_DB = Join-Path $dataRoot 'candy.db'
	$env:CANDY_PUBLIC = $publicDir
	if (-not $env:TZ_APP) {
		# The local IANA timezone decides when a new day starts for the jar, streaks and the time log
		$env:TZ_APP = (& node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone').Trim()
	}

	Start-Process -FilePath $env:ComSpec -ArgumentList '/c', "node src\index.ts > `"$logPath`" 2>&1" -WorkingDirectory $serverDir -WindowStyle Hidden

	$ready = $false
	for ($attempt = 0; $attempt -lt 60; $attempt++) {
		if (Test-Endpoint $healthUrl) {
			$ready = $true
			break
		}
		Start-Sleep -Milliseconds 500
	}
	if (-not $ready) {
		Show-Error "Sugar Rush did not start. Check whether port $port is free. Log: $logPath"
	}
}

# Open in the default browser
Start-Process $appUrl

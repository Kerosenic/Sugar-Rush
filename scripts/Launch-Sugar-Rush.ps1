# Starts the Sugar Rush server (if it is not already running) and opens it in the default browser.
# Used by the desktop shortcut that scripts/Install-Sugar-Rush.ps1 creates.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $projectRoot 'server'
$publicDir = Join-Path $projectRoot 'web\build'
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$logPath = Join-Path $dataRoot 'server.log'
$firstPort = if ($env:PORT) { [int]$env:PORT } else { 3000 }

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

# Reuse a running Sugar Rush, otherwise take the first free port
$port = $null
$freePort = $null
for ($candidate = $firstPort; $candidate -lt $firstPort + 10; $candidate++) {
	if (Test-SugarRush $candidate) {
		$port = $candidate
		break
	}
	if ($null -eq $freePort -and -not (Test-PortInUse $candidate)) {
		$freePort = $candidate
	}
}

if ($null -eq $port) {
	if ($null -eq $freePort) {
		Show-Error "Ports $firstPort to $($firstPort + 9) are all in use. Close other programs using them and try again."
	}
	if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
		Show-Error 'Node.js was not found. Install Node 24 from https://nodejs.org and run Install-Windows.cmd again.'
	}
	if (-not (Test-Path (Join-Path $publicDir 'index.html'))) {
		Show-Error 'Sugar Rush is not built yet. Double-click Install-Windows.cmd in the Sugar Rush folder first.'
	}

	$port = $freePort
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

# Open in the default browser
Start-Process "http://127.0.0.1:$port"

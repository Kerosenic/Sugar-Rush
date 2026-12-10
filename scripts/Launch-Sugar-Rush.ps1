$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$dbPath = Join-Path $dataRoot 'candy.db'
$apiUrl = 'http://127.0.0.1:3000/api/health'
$webUrl = 'http://localhost:5173'

New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
$env:CANDY_DB = $dbPath
$env:HOST = '127.0.0.1'
$env:PORT = '3000'

function Test-Endpoint([string]$url) {
	try {
		$response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
		return $response.StatusCode -eq 200
	} catch {
		return $false
	}
}

if (-not (Test-Endpoint $apiUrl)) {
	Start-Process -FilePath $env:ComSpec -ArgumentList '/c', 'pnpm --dir server dev' -WorkingDirectory $projectRoot -WindowStyle Hidden
}

$apiReady = $false
for ($attempt = 0; $attempt -lt 60; $attempt++) {
	if (Test-Endpoint $apiUrl) {
		$apiReady = $true
		break
	}
	Start-Sleep -Seconds 1
}
if (-not $apiReady) {
	throw "Sugar Rush API did not start. Check whether port 3000 is available."
}

if (-not (Test-Endpoint $webUrl)) {
	Start-Process -FilePath $env:ComSpec -ArgumentList '/c', 'pnpm dev -- --host 127.0.0.1 --port 5173 --strictPort' -WorkingDirectory (Join-Path $projectRoot 'web') -WindowStyle Hidden
}

$webReady = $false
for ($attempt = 0; $attempt -lt 60; $attempt++) {
	if (Test-Endpoint $webUrl) {
		$webReady = $true
		break
	}
	Start-Sleep -Seconds 1
}
if (-not $webReady) {
	throw "Sugar Rush web app did not start. Check whether port 5173 is available."
}

Start-Process $webUrl

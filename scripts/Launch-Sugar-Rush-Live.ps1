# Runs Sugar Rush straight from the source code with live reload, so the app always matches
# what is currently saved in the editor (no build step):
#   - API:  node --watch on :3000, restarts whenever a server file is saved
#   - Web:  Vite dev server on :5173, hot-reloads the page whenever a web file is saved
# Run it by double-clicking Launch-Live.cmd in the repository root. Close the window
# (or press Ctrl+C) to stop both servers.
# Uses its own database (candy-dev.db) so unfinished code never touches the installed app's data.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $projectRoot 'server'
$webDir = Join-Path $projectRoot 'web'
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$apiPort = 3000   # vite.config.ts proxies /api here
$webPort = 5173
$url = "http://localhost:$webPort/"

$Host.UI.RawUI.WindowTitle = 'Sugar Rush Live'
function Step([string]$text) { Write-Host "==> $text" -ForegroundColor Magenta }

function Test-PortInUse([int]$port) {
	$client = New-Object System.Net.Sockets.TcpClient
	try { $client.Connect('127.0.0.1', $port); return $true } catch { return $false } finally { $client.Close() }
}

function Wait-Port([int]$port, [int]$seconds) {
	for ($i = 0; $i -lt $seconds * 2; $i++) {
		if (Test-PortInUse $port) { return $true }
		Start-Sleep -Milliseconds 500
	}
	return $false
}

# Prerequisites
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js was not found. Install Node 24 or newer from https://nodejs.org.' }
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { throw 'pnpm was not found. Run Install-Windows.cmd once, or run: npm install --global pnpm' }

# Install dependencies when missing or when a lockfile changed since the last install
foreach ($dir in @($serverDir, $webDir)) {
	$lock = Join-Path $dir 'pnpm-lock.yaml'
	$marker = Join-Path $dir 'node_modules\.modules.yaml'
	if (-not (Test-Path $marker) -or (Get-Item $lock).LastWriteTime -gt (Get-Item $marker).LastWriteTime) {
		Step "Installing dependencies in $(Split-Path -Leaf $dir)"
		& pnpm --dir $dir install --frozen-lockfile
		if ($LASTEXITCODE -ne 0) { throw "pnpm install failed in $dir" }
	}
}

# Already running? Just open the browser.
if ((Test-PortInUse $webPort) -and (Test-PortInUse $apiPort)) {
	Step "Sugar Rush Live is already running, opening $url"
	Start-Process $url
	Start-Sleep -Seconds 2
	exit 0
}
foreach ($port in @($apiPort, $webPort)) {
	if (Test-PortInUse $port) { throw "Port $port is used by another program. Close it and try again." }
}

New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
$env:HOST = '127.0.0.1'
$env:PORT = "$apiPort"
$env:CANDY_DB = Join-Path $dataRoot 'candy-dev.db'
if (-not $env:TZ_APP) {
	$env:TZ_APP = (& node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone').Trim()
}

Step "Starting API with file watching on :$apiPort (database: $env:CANDY_DB)"
$api = Start-Process -FilePath 'node' -ArgumentList '--watch', 'src/index.ts' -WorkingDirectory $serverDir -NoNewWindow -PassThru
if (-not (Wait-Port $apiPort 30)) { throw "The API did not start on port $apiPort. See the output above." }

try {
	Step "Starting web app with hot reload on :$webPort"
	# Open the browser once Vite is listening; Vite itself stays in the foreground
	$opener = Start-Job -ArgumentList $webPort, $url -ScriptBlock {
		param($port, $url)
		for ($i = 0; $i -lt 120; $i++) {
			$client = New-Object System.Net.Sockets.TcpClient
			try { $client.Connect('127.0.0.1', $port); $client.Close(); Start-Process $url; return } catch { $client.Close() }
			Start-Sleep -Milliseconds 500
		}
	}
	Write-Host '    Save any file in VS Code and the app updates. Close this window or press Ctrl+C to stop.' -ForegroundColor DarkGray
	& pnpm --dir $webDir exec vite dev --port $webPort --strictPort
} finally {
	Remove-Job $opener -Force -ErrorAction SilentlyContinue
	if ($api -and -not $api.HasExited) {
		# node --watch runs the app as a child process; stop the whole tree
		& taskkill /PID $api.Id /T /F 2>&1 | Out-Null
	}
}

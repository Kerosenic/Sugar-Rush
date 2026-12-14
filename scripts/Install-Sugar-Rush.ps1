# Installs Sugar Rush for Windows without Docker and creates a desktop shortcut.
# Run it by double-clicking Install-Windows.cmd in the repository root.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$dataRoot = Join-Path $env:LOCALAPPDATA 'Candy'
$launcher = Join-Path $PSScriptRoot 'Launch-Sugar-Rush.ps1'

function Step([string]$text) { Write-Host "==> $text" -ForegroundColor Magenta }

function Invoke-Checked([string]$exe, [string[]]$arguments) {
	& $exe @arguments
	if ($LASTEXITCODE -ne 0) { throw "'$exe $($arguments -join ' ')' failed with exit code $LASTEXITCODE" }
}

# 1. Prerequisites: Node 24+ and pnpm
Step 'Checking Node.js'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
	throw 'Node.js was not found. Install Node 24 or newer from https://nodejs.org, then run this installer again.'
}
$nodeMajor = [int]((& node -p 'parseInt(process.versions.node)').Trim())
if ($nodeMajor -lt 24) {
	throw "Node $nodeMajor is installed, but Sugar Rush needs Node 24 or newer. Get it from https://nodejs.org."
}

Step 'Checking pnpm'
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
	try { & corepack enable pnpm } catch {}
	if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
		Invoke-Checked 'npm' @('install', '--global', 'pnpm@11')
	}
}

# 2. Dependencies and frontend build
Push-Location $projectRoot
try {
	Step 'Installing server dependencies'
	Invoke-Checked 'pnpm' @('--dir', 'server', 'install', '--frozen-lockfile')
	Step 'Installing web dependencies'
	Invoke-Checked 'pnpm' @('--dir', 'web', 'install', '--frozen-lockfile')
	Step 'Building the web app'
	Invoke-Checked 'pnpm' @('--dir', 'web', 'build')
} finally {
	Pop-Location
}

# 3. Shortcut icon: an .ico file that wraps the existing PNG icons
Step 'Creating the icon'
New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
$iconPath = Join-Path $dataRoot 'sugar-rush.ico'
$pngs = @(
	@{ Size = 32; Path = Join-Path $projectRoot 'web\static\icon-32.png' },
	@{ Size = 192; Path = Join-Path $projectRoot 'web\static\icon-192.png' },
	@{ Size = 512; Path = Join-Path $projectRoot 'web\static\icon-512.png' }
) | Where-Object { Test-Path $_.Path }
$stream = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter($stream)
$writer.Write([UInt16]0)            # reserved
$writer.Write([UInt16]1)            # type: icon
$writer.Write([UInt16]$pngs.Count)  # image count
$offset = 6 + 16 * $pngs.Count
$blobs = @()
foreach ($png in $pngs) {
	$bytes = [System.IO.File]::ReadAllBytes($png.Path)
	$dim = if ($png.Size -ge 256) { 0 } else { $png.Size }  # 0 means 256 or larger
	$writer.Write([byte]$dim)
	$writer.Write([byte]$dim)
	$writer.Write([byte]0)          # palette size
	$writer.Write([byte]0)          # reserved
	$writer.Write([UInt16]1)        # color planes
	$writer.Write([UInt16]32)       # bits per pixel
	$writer.Write([UInt32]$bytes.Length)
	$writer.Write([UInt32]$offset)
	$offset += $bytes.Length
	$blobs += , $bytes
}
foreach ($bytes in $blobs) { $writer.Write($bytes) }
$writer.Flush()
[System.IO.File]::WriteAllBytes($iconPath, $stream.ToArray())
$writer.Dispose()

# 4. Stop Sugar Rush servers started by the launcher (any port), so the new build is served
#    and server.log is free. They are the cmd wrappers that redirect into our log file.
$port = if ($env:PORT) { [int]$env:PORT } else { 3080 }
$logPath = Join-Path $dataRoot 'server.log'
$processes = Get-CimInstance Win32_Process
$wrappers = $processes | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -and $_.CommandLine.Contains($logPath) }
if ($wrappers) {
	Step 'Stopping the running Sugar Rush server'
	foreach ($wrapper in $wrappers) {
		$processes | Where-Object { $_.ParentProcessId -eq $wrapper.ProcessId } |
			ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
		Stop-Process -Id $wrapper.ProcessId -Force -ErrorAction SilentlyContinue
	}
	Start-Sleep -Milliseconds 500
}

# 5. Start the server at login, hidden
Step 'Starting Sugar Rush automatically at login'
$powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$launcherArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`""
$shell = New-Object -ComObject WScript.Shell
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Sugar Rush Server.lnk'
$shortcut = $shell.CreateShortcut($startupLink)
$shortcut.TargetPath = $powershellExe
$shortcut.Arguments = $launcherArgs
$shortcut.WorkingDirectory = $projectRoot
$shortcut.IconLocation = "$iconPath,0"
$shortcut.Description = 'Starts the Sugar Rush server in the background'
$shortcut.WindowStyle = 7  # minimized, so no console flashes up
$shortcut.Save()
Write-Host "    $startupLink"

# 6. Desktop and Start Menu shortcuts that run the launcher with -Open: it starts the server if
#    needed (restarting one that runs outdated code) and then opens the app
Step 'Creating shortcuts'
$appUrl = "http://localhost:$port/"
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
	# Older installs used a plain .url link, which opened the page without checking the server
	Remove-Item -LiteralPath (Join-Path $folder 'Sugar Rush.url') -ErrorAction SilentlyContinue
	$target = Join-Path $folder 'Sugar Rush.lnk'
	$shortcut = $shell.CreateShortcut($target)
	$shortcut.TargetPath = $powershellExe
	$shortcut.Arguments = "$launcherArgs -Open"
	$shortcut.WorkingDirectory = $projectRoot
	$shortcut.IconLocation = "$iconPath,0"
	$shortcut.Description = 'Sugar Rush: to-do list, time log and candy jar'
	$shortcut.WindowStyle = 7  # minimized, so no console flashes up
	$shortcut.Save()
	Write-Host "    $target"
}

# 7. Start the server now so the shortcut works right away
Step 'Starting Sugar Rush'
& $powershellExe -NoProfile -ExecutionPolicy Bypass -File $launcher
if ($LASTEXITCODE -ne 0) { throw 'Sugar Rush could not be started.' }

Write-Host ''
Write-Host "Sugar Rush is installed and running at $appUrl" -ForegroundColor Green
Write-Host 'Double-click "Sugar Rush" on your desktop to open it. The server starts by itself when you sign in.'
Write-Host "Your data is stored in $dataRoot"

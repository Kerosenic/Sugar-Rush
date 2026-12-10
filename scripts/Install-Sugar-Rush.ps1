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

# 4. Desktop and Start Menu shortcuts
Step 'Creating shortcuts'
$shell = New-Object -ComObject WScript.Shell
$targets = @(
	(Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sugar Rush.lnk'),
	(Join-Path ([Environment]::GetFolderPath('Programs')) 'Sugar Rush.lnk')
)
foreach ($target in $targets) {
	$shortcut = $shell.CreateShortcut($target)
	$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
	$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`""
	$shortcut.WorkingDirectory = $projectRoot
	$shortcut.IconLocation = "$iconPath,0"
	$shortcut.Description = 'Sugar Rush: to-do list, time log and candy jar'
	$shortcut.WindowStyle = 7  # minimized, so no console flashes up
	$shortcut.Save()
	Write-Host "    $target"
}

Write-Host ''
Write-Host 'Sugar Rush is installed. Double-click "Sugar Rush" on your desktop to start it.' -ForegroundColor Green
Write-Host "Your data is stored in $dataRoot"

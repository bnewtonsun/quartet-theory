# Starts the barbershop app on this PC. The first time, it also installs what the reader needs, in one folder:
#   %LOCALAPPDATA%\BarbershopReader\tools
# Deleting that folder uninstalls it. Nothing needs administrator rights, and nothing else on the PC changes.
# Written for Windows PowerShell 5.1, which every Windows PC has.
param(
    [switch]$Replace,   # closes another version without asking, for tests
    [switch]$SetupOnly  # for the desktop version, which runs this without a window, shows its lines and then starts the app itself
)
$ErrorActionPreference = "Stop"
if ($SetupOnly) { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) }
$ProgressPreference = "SilentlyContinue"  # the progress bar makes downloads many times slower

$UvVersion = "0.11.32"
$UvHash = "acfde570451cfdb8689fa159a138ee805ba4e241c466432750302c86254b0984"

$reader = Split-Path -Parent $PSScriptRoot
$pages = Join-Path (Split-Path -Parent $reader) "app/dist"
$lock = Join-Path $PSScriptRoot "requirements.lock"
$data = if ($env:BARBERSHOP_DATA) { $env:BARBERSHOP_DATA } else { Join-Path $env:LOCALAPPDATA "BarbershopReader" }  # the Store version has its own
$tools = Join-Path $data "tools"
$uv = Join-Path $tools "uv.exe"
$environment = Join-Path $tools "env"
$python = Join-Path $environment "Scripts/python.exe"
$build = Join-Path (Split-Path -Parent $reader) "app/build.txt"
$port = 8765
$address = "http://127.0.0.1:$port"
$done = Join-Path $tools "installed.txt"  # holds the hash of the list that was installed

function Invoke-Checked($what, $program, $arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "$what did not work (code $LASTEXITCODE)." }
}

function Install-Reader($wanted) {
    $update = Test-Path $python  # an older version of the app was installed, so only what is new has to come
    if ($update) { Write-Host "Updating the app. This happens once and needs the internet." }
    else { Write-Host "Setting up the app. This happens once, needs the internet and can take several minutes." }
    New-Item -ItemType Directory -Force $tools | Out-Null
    if (Test-Path $done) { Remove-Item $done }

    if (-not (Test-Path $uv)) {
        Write-Host "1 of 3: the installer"
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $zip = Join-Path $tools "uv.zip"
        Invoke-WebRequest -UseBasicParsing "https://github.com/astral-sh/uv/releases/download/$UvVersion/uv-x86_64-pc-windows-msvc.zip" -OutFile $zip
        if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $UvHash) { Remove-Item $zip; throw "The installer that was downloaded is not the expected file." }
        Expand-Archive $zip $tools -Force
        Remove-Item $zip
    }

    Write-Host "2 of 3: Python and its libraries"
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $tools "python"
    $env:UV_NO_CACHE = "1"
    $env:UV_NO_CONFIG = "1"
    $sync = @("pip", "sync", "--quiet", "--require-hashes", "--only-binary", ":all:", "--python", $python, $lock)
    if ($update) {
        & $uv @sync
        $update = $LASTEXITCODE -eq 0
    }
    if (-not $update) {
        Invoke-Checked "Installing Python" $uv @("venv", "--quiet", "--clear", "--managed-python", "--python", "3.13", $environment)
        Invoke-Checked "Installing the libraries" $uv $sync
    }
    # Windows looks for these beside the Python program itself.
    $base = (& $python -c "import sys; print(sys.base_prefix)")
    Get-ChildItem $environment -Filter "*140*.dll" | ForEach-Object {
        if (-not (Test-Path (Join-Path $base $_.Name))) { Copy-Item $_.FullName $base }
    }

    Write-Host "3 of 3: the music reading models"
    Invoke-Checked "Downloading the models" $python @((Join-Path $reader "homr_page.py"))
    Set-Content $done $wanted
}

# Everything was installed, but the program that starts Python is gone. A virus scanner may have taken it. The libraries stay.
function Repair-Python {
    Write-Host "A part of the app is missing: $python. A virus scanner may have removed it. Putting it back."
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $tools "python"
    $env:UV_NO_CACHE = "1"
    $env:UV_NO_CONFIG = "1"
    Invoke-Checked "Putting it back" $uv @("venv", "--quiet", "--allow-existing", "--managed-python", "--python", "3.13", $environment)
    if (-not (Test-Path $python)) { throw "$python was removed again. Look at the recent messages of your virus scanner." }
}

function Get-Answer($path) {
    try { Invoke-RestMethod "$address$path" -TimeoutSec 5 } catch { $null }
}

# Another version that is still running would open instead of this one, and its files could not be updated.
function Close-OtherVersion {
    $running = Get-Answer "/api/reader"
    if (-not $running -or "$($running.reader.name)" -notlike "barbershop reader*") { return $true }
    $theirs = "$((Get-Answer '/api/app').build)"
    $mine = if (Test-Path $build) { (Get-Content $build -Raw).Trim() } else { "" }
    if ($theirs -and $theirs -eq $mine -and -not $SetupOnly) { return $true }  # the same version, so the app only opens another tab

    $which = if ($theirs) { "version $theirs" } else { "an older version" }
    Write-Host "The app is already running: $which. Answer the question in the other window."
    if (-not $Replace) {
        Add-Type -AssemblyName System.Windows.Forms
        $owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
        $question = "Another copy of the app is still running ($which).`n`nIf you have unsaved work or a PDF being read in it, finish and save that first.`n`nClose it and start this version ($mine)?"
        if ([System.Windows.Forms.MessageBox]::Show($owner, $question, "Quartet Theory", "OKCancel", "Warning") -ne "OK") {
            Write-Host "This version was not started. The other copy is still running."
            return $false
        }
    }
    try { Invoke-RestMethod "$address/api/app/stop" -Method Post -TimeoutSec 5 | Out-Null } catch { }  # builds up to 2026-12-24 do not know this
    for ($i = 0; $i -lt 20 -and (Get-Answer "/api/reader"); $i++) {
        if ($i -eq 5) {
            foreach ($id in (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -Unique) {
                $program = (Get-Process -Id $id -ErrorAction SilentlyContinue).Path
                if ($program -and $program.StartsWith([IO.Path]::GetFullPath($tools), "OrdinalIgnoreCase")) { cmd /c "taskkill /PID $id /T /F >nul 2>&1" }
            }
        }
        Start-Sleep -Milliseconds 500
    }
    if (Get-Answer "/api/reader") { throw "The other copy of the app could not be closed. Close its window, then start this version again." }
    Write-Host "The other copy was closed. If its black window still shows, you can close it. Reload any Barbershop tab that is still open, after saving."
    return $true
}

try {
    if (-not (Test-Path $lock)) { throw "Some files are missing. If you opened this inside the ZIP file, choose Extract All first." }
    if (-not (Close-OtherVersion)) { if ($SetupOnly) { exit 3 } else { exit 0 } }
    $wanted = (Get-FileHash $lock -Algorithm SHA256).Hash
    if (-not (Test-Path $done) -or (Get-Content $done) -ne $wanted) { Install-Reader $wanted }
    elseif (-not (Test-Path $python)) { if (Test-Path $uv) { Repair-Python } else { Install-Reader $wanted } }
    if ($SetupOnly) { exit 0 }
    $env:PYTHONUTF8 = "1"
    $arguments = @((Join-Path (Split-Path -Parent $reader) "app/serve.py"), "--open")
    if (Test-Path (Join-Path $pages "index.html")) { $arguments += @("--pages", $pages) }
    Invoke-Checked "Starting the app" $python $arguments
} catch {
    Write-Host ""
    Write-Host "The app could not start: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Closing this window and trying again is safe. If it keeps happening, copy the text above and send it on."
    exit 1
}

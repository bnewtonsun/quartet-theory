# Lets the installed app sing a song with a stand-in for the Synthesizer V plugin: plugin.ps1 <the app's program>
param([string]$App)
$ErrorActionPreference = "Stop"
# The plugin where the real installer puts it, and the program and one voice where Synthesizer V keeps them.
git clone --quiet --depth 1 --branch 7.0.12 https://github.com/juce-framework/JUCE.git C:/juce
cmake -S vocals/host/standin -B C:/standin -DJUCE_MODULES=C:/juce/modules | Out-Null
cmake --build C:/standin --config Release --parallel | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { throw "The stand-in could not be built." }
New-Item -ItemType Directory -Force "$env:CommonProgramFiles/VST3" | Out-Null
Copy-Item C:/standin/Pretend.vst3 "$env:CommonProgramFiles/VST3/Synthesizer V Studio 2 Plugin.vst3"
$studio = "C:/Program Files/Synthesizer V Studio 2 Pro"
if (-not (Test-Path $studio)) {
  New-Item -ItemType Directory $studio | Out-Null
  Copy-Item C:/Windows/System32/notepad.exe "$studio/synthv-studio.exe"
}
# The files of an installed voice do not say its name. The app learns it from the projects that the program remembers.
$studioFiles = "$env:APPDATA/Dreamtonics/Synthesizer V Studio 2"
New-Item -ItemType Directory -Force "$studioFiles/databases/one/201", "$studioFiles/recovery/1" | Out-Null
[IO.File]::WriteAllText("$studioFiles/databases/one/201/voice.dnni", "")
$voice = '{"name": "Danny", "language": "english", "languageOverride": "", "backendType": "SVR3", "version": "201"}'
[IO.File]::WriteAllText("$studioFiles/recovery/1/A song.svp", "{`"tracks`": [{`"name`": `"Lead`", `"mainRef`": {`"database`": $voice}, `"groups`": []}]}")

if (-not (Get-Process Barbershop -ErrorAction SilentlyContinue)) { Start-Process $App }
$at = "http://127.0.0.1:8765/api"
function Ask($path, $method = "Get", $more = @{}) { Invoke-RestMethod "$at$path" -Method $method -TimeoutSec 60 @more }
for ($i = 0; $i -lt 240; $i++) { try { Ask "/app" | Out-Null; break } catch { Start-Sleep 2 } }
for ($i = 0; $i -lt 30; $i++) { $about = Ask "/vocals"; if ($about.synthesizer.plugin -and $about.voices.known -contains "Danny") { break }; Start-Sleep 2 }
$about | ConvertTo-Json -Depth 5
if (-not $about.synthesizer.plugin) { throw "The app did not find the plugin or its own library." }
if ($about.voices.known -notcontains "Danny") { throw "The app did not find the installed voice." }
$sent = Ask "/vocals/handoffs?title=By%20the%20plugin" Post @{ InFile = "app/test/aura-lee.barbershop"; ContentType = "application/octet-stream" }
Ask "/vocals/voices" Post @{ Body = '{"T": "Danny", "L": "Danny", "R": "Danny", "B": "Danny"}'; ContentType = "application/json" } | Out-Null
Ask "/vocals/handoffs/$($sent.id)/sing" Post | Out-Null
$began = Get-Date
do {
  Start-Sleep 3
  $now = Ask "/vocals/handoffs/$($sent.id)"
  if ($now.singing.state -eq "failed") { throw "The plugin did not sing: $($now.singing.problem)" }
  if (((Get-Date) - $began).TotalMinutes -gt 10) { $now | ConvertTo-Json -Depth 5; throw "It took too long." }
} until ($now.state -in "done", "failed")
$now | ConvertTo-Json -Depth 5
if ($now.state -ne "done") { throw "The singing did not come back." }
"Sung and mixed in {0:n0} seconds." -f ((Get-Date) - $began).TotalSeconds
# The app may leave no plugin running.
$left = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -like "python*" -and $_.CommandLine -like "*sing_with_plugin.py*" })
if ($left) { throw "Something is still running: $($left.CommandLine)" }

# The song file can be from an older version of the app, with other words. Singing again has to replace it.
$songFile = @(Get-ChildItem "$HOME/Barbershop/App data/song.json", "$env:USERPROFILE/Barbershop/App data/song.json" -ErrorAction SilentlyContinue)[0].FullName
$right = [IO.File]::ReadAllText($songFile)
$older = $right -replace '"notes"', '"older"'
if ($older -eq $right) { throw "The song file has no notes to change." }
[IO.File]::WriteAllText($songFile, $older)

# Closing the app while the plugin sings ends that too. Python is in the app's folder, so the installer could not replace it otherwise.
Ask "/vocals/handoffs/$($sent.id)/sing" Post | Out-Null
function Singing { @(Get-CimInstance Win32_Process | Where-Object { $_.Name -like "python*" -and $_.CommandLine -like "*sing_with_plugin.py*" }) }
for ($i = 0; $i -lt 60 -and -not (Singing); $i++) { Start-Sleep -Milliseconds 500 }
if (-not (Singing)) { throw "The plugin did not start again." }
if ([IO.File]::ReadAllText($songFile) -cne $right) { throw "An older song file was sung again." }
"An older song file was replaced before singing."
$window = Get-Process Barbershop
$window.CloseMainWindow() | Out-Null
if (-not $window.WaitForExit(30000)) { throw "The app did not close while the plugin was singing." }
Start-Sleep 2
if ($left = Singing) { throw "The plugin goes on after the app was closed: $($left.CommandLine)" }
"Closing the app ended the singing."

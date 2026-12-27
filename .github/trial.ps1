param([string]$Kind)
$ErrorActionPreference = "Continue"
if ($Kind -eq "msix") {
  curl.exe -sSL -o C:/claude.msix -w "%{http_code} %{url_effective} %{size_download}`n" "https://claude.ai/api/desktop/win32/x64/msix/latest/redirect"
  try { Add-AppxPackage C:/claude.msix } catch { "$_" }
} else { winget install --id Anthropic.Claude --accept-source-agreements --accept-package-agreements --disable-interactivity 2>&1 | Select-Object -Last 6 }
"--- packages"; Get-AppxPackage *Claude* | Format-List Name, Version, PackageFamilyName, InstallLocation
Get-ChildItem "$env:LOCALAPPDATA/AnthropicClaude" -ErrorAction SilentlyContinue | Select-Object Name
$p = Get-AppxPackage *Claude* | Select-Object -First 1
if ($p) { "--- manifest"; Get-Content "$($p.InstallLocation)/AppxManifest.xml" }
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class Shell {
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] public static extern int AssocQueryStringW(int flags, int what, string of, string extra, StringBuilder o, ref int size);
  public static string Ask(int flags, int what, string of) { int n = 1024; var b = new StringBuilder(n); int r = AssocQueryStringW(flags, what, of, null, b, ref n); return r == 0 ? b.ToString() : "0x" + r.ToString("x"); }
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IActivate { int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, int options, out int pid); }
  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class Manager { }
  public static string Open(string id, string args) { int pid; int r = ((IActivate)new Manager()).ActivateApplication(id, args, 0, out pid); return "0x" + r.ToString("x") + " pid " + pid; }
}
"@
foreach ($of in ".mcpb", ".dxt") { foreach ($w in 1, 2, 4, 20, 21) { "$of $w = $([Shell]::Ask(0, $w, $of))" } }
foreach ($w in 1, 2, 4, 20, 21) { "claude: $w = $([Shell]::Ask(0x1000, $w, 'claude'))" }
$id = [Shell]::Ask(0x1000, 21, "claude")
# A small extension
New-Item -ItemType Directory -Force C:/ext/server | Out-Null
'{"manifest_version":"0.3","name":"trial","display_name":"Trial","version":"1.0.0","description":"A trial.","author":{"name":"Trial"},"server":{"type":"node","entry_point":"server/index.js","mcp_config":{"command":"node","args":["${__dirname}/server/index.js"],"env":{}}}}' | Set-Content C:/ext/manifest.json -Encoding ascii
'process.stdin.resume();' | Set-Content C:/ext/server/index.js -Encoding ascii
$folder = "$env:USERPROFILE/Barbershop"; New-Item -ItemType Directory -Force $folder | Out-Null
python -c "import zipfile; z=zipfile.ZipFile(r'$folder/Trial for Claude.mcpb','w'); z.write('C:/ext/manifest.json','manifest.json'); z.write('C:/ext/server/index.js','server/index.js'); z.close()"
$file = (Resolve-Path "$folder/Trial for Claude.mcpb").Path
function Picture($name) {
  Start-Sleep 1
  powershell -NoProfile -ExecutionPolicy Bypass -File desktop/test/screen.ps1 -Do picture -Text "C:/$name.jpg" | Out-Null
  "PICTURE $name $([Convert]::ToBase64String([IO.File]::ReadAllBytes("C:/$name.jpg")))"
}
function State($name) {
  "--- $name"
  Get-Process claude -ErrorAction SilentlyContinue | Select-Object Id, MainWindowTitle, Path | Format-Table -AutoSize | Out-String -Width 200
  Picture $name
}
$exe = [Shell]::Ask(0x1000, 2, "claude")
if ($p) { $exe = (Get-ChildItem $p.InstallLocation -Recurse -Filter claude.exe | Select-Object -First 1).FullName }
"program: $exe"
function Open-File($how) {
  "--- with the file, $how"
  try { if ($how -eq "by its id") { [Shell]::Open("$($p.PackageFamilyName)!Claude", "`"$file`"") } else { Start-Process $exe -ArgumentList "`"$file`"" } } catch { "$_" }
}
"--- start"; Start-Process "claude://"
Start-Sleep 30; State "started"
if ($p) { Open-File "by its id"; Start-Sleep 15; State "by-id" }
Open-File "by its program"; Start-Sleep 15; State "by-program"
"--- closed, then with the file"; Get-Process claude -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 4
Open-File $(if ($p) { "by its id" } else { "by its program" }); Start-Sleep 30; State "cold"
"--- logs"
$homes = @("$env:LOCALAPPDATA\Claude", "$env:LOCALAPPDATA\Claude-Data", "$env:APPDATA\Claude", "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache")
foreach ($d in $homes) { if (Test-Path $d) { Get-ChildItem $d -Recurse -Depth 3 -Force -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "Cache|vm_bundles|IndexedDB|Storage" } | ForEach-Object { "$($_.Length) $($_.FullName)" } } }
foreach ($d in $homes) { Get-ChildItem $d -Recurse -File -Include *.log, claude_desktop_config.json -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch "^0000" } | ForEach-Object { "== $($_.FullName)"; $f = [IO.File]::Open($_.FullName, "Open", "Read", "ReadWrite, Delete"); (New-Object IO.StreamReader($f)).ReadToEnd().Split("`n") | Select-Object -Last 120; $f.Close() } }

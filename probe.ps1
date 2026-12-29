$ErrorActionPreference = "Continue"
dotnet build desktop/Barbershop.csproj -c Release --nologo -v quiet -o C:/prog
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Drawing; using System.Runtime.InteropServices; using System.Text;
public static class Shell {
 [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx, cy; }
 [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr bitmap); }
 [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void SHCreateItemFromParsingName(string path, IntPtr bc, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IFactory item);
 [DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, int f, IntPtr a, IntPtr b);
 [DllImport("shlwapi.dll", CharSet=CharSet.Unicode)] static extern int AssocQueryStringW(int flags, int str, string assoc, string extra, StringBuilder o, ref int n);
 public static string Assoc(int what) { int n = 1000; var s = new StringBuilder(n); int r = AssocQueryStringW(0, what, ".barbershop", null, s, ref n); return r == 0 ? s.ToString() : "0x" + r.ToString("x"); }
 public static string Look(string path, int size) {
  var id = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"); IFactory f; SHCreateItemFromParsingName(path, IntPtr.Zero, ref id, out f);
  IntPtr b; int r = f.GetImage(new SIZE { cx = size, cy = size }, 4, out b); if (r != 0) return "fault " + r.ToString("x");
  using (var i = Image.FromHbitmap(b)) using (var m = new System.IO.MemoryStream()) { i.Save(m, System.Drawing.Imaging.ImageFormat.Png); return Convert.ToBase64String(m.ToArray()); }
 }
}
"@
function See($what) {
  [Shell]::SHChangeNotify(0x08000000, 0, 0, 0); Start-Sleep 3
  $script:n++; $f = "C:\songs\song$n.barbershop"; New-Item -ItemType Directory C:\songs -Force | Out-Null; Set-Content $f "x"
  "== $what | type $([Shell]::Assoc(3)) | icon $([Shell]::Assoc(15)) | id $([Shell]::Assoc(20)) | program $([Shell]::Assoc(2))"
  foreach ($s in 16, 48, 256) { "PIC $n $s $([Shell]::Look($f, $s))" }
  foreach ($s in 48) { "PIC same$n $s $([Shell]::Look('C:\songs\song1.barbershop', $s))" }
}
$dir = "$env:LOCALAPPDATA\Programs\Barbershop Chords"; New-Item -ItemType Directory $dir -Force | Out-Null
function Reg-On { Copy-Item C:/prog/* $dir -Recurse -Force
  $c = "HKCU:\Software\Classes"
  New-Item "$c\.barbershop" -Force -Value "BarbershopChords.Project" | Out-Null
  New-Item "$c\BarbershopChords.Project" -Force -Value "Quartet Theory project" | Out-Null
  New-Item "$c\BarbershopChords.Project\DefaultIcon" -Force -Value "$dir\Barbershop.exe,0" | Out-Null
  New-Item "$c\BarbershopChords.Project\shell\open\command" -Force -Value "`"$dir\Barbershop.exe`" `"%1`"" | Out-Null }
function Reg-Off { Remove-Item "HKCU:\Software\Classes\.barbershop", "HKCU:\Software\Classes\BarbershopChords.Project" -Recurse -Force }
$bin = (Get-ChildItem "C:/Program Files (x86)/Windows Kits/10/bin/10.*/x64/makeappx.exe" | Sort-Object FullName | Select-Object -Last 1).DirectoryName
$cert = New-SelfSignedCertificate -Type Custom -Subject "CN=Quartet Theory Test" -KeyUsage DigitalSignature -CertStoreLocation Cert:/CurrentUser/My -TextExtension "2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}"
Export-Certificate -Cert $cert -FilePath C:/test.cer | Out-Null; Import-Certificate C:/test.cer -CertStoreLocation Cert:/LocalMachine/TrustedPeople | Out-Null
function Pack($to, $version, $logo) {
  Remove-Item C:/p -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory C:/p/store, C:/p/python | Out-Null
  Copy-Item C:/prog/* C:/p -Recurse; Copy-Item desktop/store/*.png C:/p/store; Copy-Item C:/Windows/System32/where.exe C:/p/python/python.exe
  $x = (Get-Content desktop/store/AppxManifest.xml -Raw).Replace("{NAME}", "QuartetTheory.Test").Replace("{PUBLISHER}", "CN=Quartet Theory Test").Replace("{PUBLISHER_NAME}", "Test").Replace("{VERSION}", $version)
  if ($logo) { $x = $x.Replace("Quartet Theory project</uap:DisplayName>", "Quartet Theory project</uap:DisplayName><uap:Logo>store\File.png</uap:Logo>"); Copy-Item filelogo/* C:/p/store }
  Set-Content C:/p/AppxManifest.xml $x -Encoding utf8
  & "$bin/makeappx.exe" pack /d C:/p /p $to /o | Select-Object -Last 1; & "$bin/signtool.exe" sign /fd SHA256 /sha1 $cert.Thumbprint $to | Select-Object -Last 1 }
Pack C:/a.msix "1.25.0.0" $false
Pack C:/b.msix "1.27.0.0" $true

$icon = "$dir\Barbershop.exe,0"
Reg-On; Add-AppxPackage C:/a.msix; See "both"
New-Item "HKCU:\Software\Classes\.barbershop\DefaultIcon" -Force -Value $icon | Out-Null; See "both, icon at the ending"
Remove-Item "HKCU:\Software\Classes\.barbershop\DefaultIcon"; New-Item "HKCU:\Software\Classes\SystemFileAssociations\.barbershop\DefaultIcon" -Force -Value $icon | Out-Null; See "both, icon at SystemFileAssociations"
Remove-Item "HKCU:\Software\Classes\SystemFileAssociations\.barbershop" -Recurse
$u = "HKCU:\Software\Classes\Unknown\DefaultIcon"
Add-AppxPackage C:/b.msix; See "both, new Store"
Reg-Off; See "new Store only, 256 logo"
Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.barbershop" -Recurse -ErrorAction SilentlyContinue | Format-List

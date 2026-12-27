# Makes a small program that starts the installed Store version the way the Start menu does, with any files it is given: start.ps1 <the package's name> <new .exe>
param([string]$Package, [string]$Target)
$ErrorActionPreference = "Stop"
$name = "$((Get-AppxPackage $Package).PackageFamilyName)!App"
Add-Type -OutputType WindowsApplication -OutputAssembly $Target -TypeDefinition @"
using System;
using System.Linq;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IApplicationActivationManager {
    [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint process);
}
[ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager { }
static class Start {
    [STAThread] static int Main(string[] files) {
        uint process;
        return ((IApplicationActivationManager)new ApplicationActivationManager()).ActivateApplication("$name", string.Join(" ", files.Select(f => "\"" + f + "\"")), 0, out process);
    }
}
"@
"$Target starts $name"

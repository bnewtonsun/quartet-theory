$kit = Get-ChildItem "C:/Program Files (x86)/Windows Kits/10/bin/10.*/x64/makeappx.exe" | Sort-Object FullName | Select-Object -Last 1
$text = (Get-Content .github/manifest.xml -Raw).Replace("{NAME}", "QuartetTheory.Test").Replace("{PUBLISHER}", "CN=Quartet Theory Test").Replace("{PUBLISHER_NAME}", "Quartet Theory Test").Replace("{VERSION}", "1.24.0.0")
$uap5 = $text.Replace('xmlns:desktop=', 'xmlns:uap5="http://schemas.microsoft.com/appx/manifest/uap/windows10/5" xmlns:desktop=').Replace('IgnorableNamespaces="uap uap3', 'IgnorableNamespaces="uap uap3 uap5')
$i = $uap5.IndexOf('Id="Claude"')
$uap5 = $uap5.Substring(0, $i) + $uap5.Substring($i).Replace('uap3:', 'uap5:').Replace('desktop:ExecutionAlias', 'uap5:ExecutionAlias')
$variants = [ordered]@{ asis = $text; uap5 = $uap5; noSubsystemOnAlias = $text.Replace('<uap3:AppExecutionAlias desktop4:Subsystem="console">', '<uap3:AppExecutionAlias>') }
foreach ($name in $variants.Keys) {
  $d = "C:/v/$name"; New-Item -ItemType Directory "$d/python", "$d/store" -Force | Out-Null
  Copy-Item C:/Windows/System32/notepad.exe "$d/Barbershop.exe"; Copy-Item C:/Windows/System32/where.exe "$d/python/python.exe"
  Copy-Item desktop/store/*.png "$d/store"
  [IO.File]::WriteAllText("$d/AppxManifest.xml", $variants[$name])
  "=== $name"; & $kit pack /v /o /d $d /p "C:/v/$name.msix" 2>&1 | Select-Object -Last 12
}
exit 0

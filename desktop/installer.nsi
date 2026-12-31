; The installer. desktop/build.py runs makensis with VERSION, NUMBER (four parts), BUILD (what app/build.txt says), FILES, ICON, SIDE (a picture) and TARGET.
; It installs for one person, so it needs no administrator rights.
Unicode true
; Not /SOLID: that saves 2 % but first writes everything into one temporary file of 600 MB, which virus scanners look through as well.
SetCompressor lzma
!include MUI2.nsh
!include LogicLib.nsh
!include x64.nsh

!define APP "Quartet Theory"
; What the app was called up to version 0.8. The folder and the entries in the registry keep that name: a virus scanner's exception
; is for the folder, and an update has to find what is there.
!define OLD "Barbershop Chords"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BarbershopChords"
!define TYPE "BarbershopChords.Project"

Name "${APP}"
OutFile "${TARGET}"
InstallDir "$LOCALAPPDATA\Programs\${OLD}"
RequestExecutionLevel user
ManifestDPIAware true
AllowSkipFiles off  ; a version with some files of another one is worse than a message
BrandingText "${APP} ${VERSION}"
VIProductVersion "${NUMBER}"
VIAddVersionKey ProductName "${APP}"
VIAddVersionKey FileDescription "${APP} installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "AGPL-3.0-or-later"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
; Beside the first and the last page. Twice the size that Windows shows at 100 %, so that it stays sharp on a dense screen.
!define MUI_WELCOMEFINISHPAGE_BITMAP "${SIDE}"
!define MUI_WELCOMEPAGE_TITLE "${APP} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${APP} for you, without changing anything for other people who use this PC.$\r$\n$\r$\nEverything the app needs is in this installer. It uses about 600 MB of disk space."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION StartApp
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; The app holds this name while it runs, see desktop/src/Program.cs.
!macro WaitUntilClosed
  ${Do}
    System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "BarbershopChords") p .r0'
    ${If} $0 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${APP} is still open. Save your song, close the app, then choose OK." /SD IDCANCEL IDOK +3
    SetErrorLevel 2
    Quit
  ${Loop}
!macroend

; Only what the installer put there. The folder is the app's own, but a person may have saved a song in it.
!macro RemoveFiles
  ; The Claude app may have a part of this app running, see assistant/server.py. It ends when it sees this, and as long as this program runs.
  System::Call 'kernel32::CreateEventW(p 0, i 1, i 1, w "QuartetTheoryUpdate") p .r0'
  System::Call 'kernel32::SetEvent(p r0)'
  ; The app's own Python needs a moment to end after the window has closed. Until then, Windows keeps its file.
  ${For} $1 1 20
    ${IfNot} ${FileExists} "$INSTDIR\python\python.exe"
      ${Break}
    ${EndIf}
    ClearErrors
    FileOpen $0 "$INSTDIR\python\python.exe" a
    ${IfNot} ${Errors}
      FileClose $0
      ${Break}
    ${EndIf}
    Sleep 500
  ${Next}
  RMDir /r "$INSTDIR\python"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\reader"
  RMDir /r "$INSTDIR\vocals"
  RMDir /r "$INSTDIR\contract"
  RMDir /r "$INSTDIR\assistant"
  Delete "$INSTDIR\Barbershop.exe"
  Delete "$INSTDIR\Barbershop.exe.config"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
!macroend

Function StartApp
  ClearErrors
  Exec '"$INSTDIR\Barbershop.exe"'
  ${If} ${Errors}  ; it was there when the installation ended
    MessageBox MB_OK|MB_ICONSTOP "${APP} could not be started. If your virus scanner has just shown a message, it blocked or removed the program. Its history shows what happened."
  ${EndIf}
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "${APP} needs a 64-bit version of Windows." /SD IDOK
    Quit
  ${EndIf}
  !insertmacro WaitUntilClosed
FunctionEnd

Function un.onInit
  !insertmacro WaitUntilClosed
FunctionEnd

Section
  ; File by file, not by moving whole folders: Windows refuses that when any program looks at one of the files, as a virus scanner
  ; may. If a file cannot be written, NSIS names it and offers to try again.
  !insertmacro RemoveFiles
  SetOutPath "$INSTDIR"
  File /r "${FILES}/*"
  ; What is on the disk now, whatever Windows or a virus scanner said while it was written.
  ClearErrors
  FileOpen $2 "$INSTDIR\app\build.txt" r
  FileRead $2 $3
  FileClose $2
  ${If} ${Errors}
  ${OrIf} $3 != "${BUILD}$\n"
  ${OrIfNot} ${FileExists} "$INSTDIR\Barbershop.exe"
  ${OrIfNot} ${FileExists} "$INSTDIR\python\python.exe"
    MessageBox MB_OK|MB_ICONSTOP "${APP} ${VERSION} was not installed completely. A virus scanner may have stopped it. Restart the PC, then run this installer again." /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
  ; What versions up to 0.12 downloaded, about 1 GB, is no longer used. Without installed.txt, the ZIP version would download it again.
  Delete "$LOCALAPPDATA\BarbershopReader\tools\installed.txt"
  RMDir /r "$LOCALAPPDATA\BarbershopReader\tools"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  Delete "$SMPROGRAMS\${OLD}.lnk"
  Delete "$DESKTOP\${OLD}.lnk"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\Barbershop.exe"
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\Barbershop.exe"

  WriteRegStr HKCU "Software\Classes\.barbershop" "" "${TYPE}"
  WriteRegStr HKCU "Software\Classes\${TYPE}" "" "${APP} project"
  WriteRegStr HKCU "Software\Classes\${TYPE}\DefaultIcon" "" "$INSTDIR\Barbershop.exe,0"
  WriteRegStr HKCU "Software\Classes\${TYPE}\shell\open\command" "" '"$INSTDIR\Barbershop.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  WriteRegStr HKCU "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Barbershop.exe"
  WriteRegStr HKCU "${KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section Uninstall
  !insertmacro RemoveFiles
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "Software\Classes\${TYPE}"
  ReadRegStr $0 HKCU "Software\Classes\.barbershop" ""
  ${If} $0 == "${TYPE}"
    DeleteRegKey HKCU "Software\Classes\.barbershop"
  ${EndIf}
  DeleteRegKey HKCU "${KEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION "Also remove the app's settings? Your songs stay.$\r$\n$\r$\nChoose No if you plan to install the app again." /SD IDNO IDNO keep
  RMDir /r "$LOCALAPPDATA\BarbershopReader"
  keep:
SectionEnd

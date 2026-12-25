; The installer. desktop/build.py runs makensis with VERSION, NUMBER (four parts), BUILD (what app/build.txt says), FILES and TARGET.
; It installs for one person, so it needs no administrator rights.
Unicode true
SetCompressor /SOLID lzma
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
AllowSkipFiles off  ; a version with some files of another one is worse than none
BrandingText "${APP} ${VERSION}"
VIProductVersion "${NUMBER}"
VIAddVersionKey ProductName "${APP}"
VIAddVersionKey FileDescription "${APP} installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "AGPL-3.0-or-later"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_WELCOMEPAGE_TITLE "${APP} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs ${APP} for you, without changing anything for other people who use this PC.$\r$\n$\r$\nThe first time the app starts, it downloads its music reading parts. That needs the internet, takes several minutes and uses about 1 GB of disk space."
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

; Moves a folder of the version that is there out of the way. Windows refuses that as long as a program uses anything in it, so
; an old version is either replaced as a whole or stays as it was.
!macro SetAside NAME
  RMDir /r "$INSTDIR\${NAME}.old"
  ${If} ${FileExists} "$INSTDIR\${NAME}\*.*"
    ClearErrors
    Rename "$INSTDIR\${NAME}" "$INSTDIR\${NAME}.old"
    ${If} ${Errors}
      StrCpy $1 "${NAME}"
    ${EndIf}
  ${EndIf}
!macroend

!macro PutBack NAME
  ${If} ${FileExists} "$INSTDIR\${NAME}.old\*.*"
    Rename "$INSTDIR\${NAME}.old" "$INSTDIR\${NAME}"
  ${EndIf}
!macroend

; Only what the installer put there. The folder is the app's own, but a person may have saved a song in it.
!macro RemoveFiles
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\reader"
  RMDir /r "$INSTDIR\vocals"
  RMDir /r "$INSTDIR\contract"
  RMDir /r "$INSTDIR\app.old"
  RMDir /r "$INSTDIR\vocals.old"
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
  StrCpy $4 0
  ${Do}
    StrCpy $1 ""
    !insertmacro SetAside "vocals"
    ${If} $1 == ""
      !insertmacro SetAside "app"
    ${EndIf}
    ${If} $1 == ""
      ${Break}
    ${EndIf}
    !insertmacro PutBack "app"
    !insertmacro PutBack "vocals"
    ; A copy that is just closing needs a moment. One more try only: moving folders again and again alarms virus scanners.
    ${If} $4 == 0
      StrCpy $4 1
      DetailPrint "Waiting for the old version to close..."
      Sleep 5000
      ${Continue}
    ${EndIf}
    DetailPrint "Something still uses the folder $1."
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "The version of ${APP} that is on this PC could not be replaced, because something still uses its files or a virus scanner protects them. Nothing was changed.$\r$\n$\r$\nIf your virus scanner has just shown a message, choose Cancel and see what it says first. Otherwise wait a moment and choose Retry. If that does not help, choose Cancel, restart the PC and run this installer again before you open the app." /SD IDCANCEL IDRETRY +3
    SetErrorLevel 3
    Quit
  ${Loop}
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
    MessageBox MB_OK|MB_ICONSTOP "${APP} ${VERSION} was not installed completely. A virus scanner may have stopped it. Restart the PC, then run this installer again." /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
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
  MessageBox MB_YESNO|MB_ICONQUESTION "Also remove the music reading parts (about 1 GB) and the app's settings? Your songs stay.$\r$\n$\r$\nChoose No if you also use the ZIP version, or plan to install the app again." /SD IDNO IDNO keep
  RMDir /r "$LOCALAPPDATA\BarbershopReader"
  keep:
SectionEnd

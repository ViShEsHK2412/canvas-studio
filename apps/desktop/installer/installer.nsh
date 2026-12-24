; Canvas Studio's additions to electron-builder's NSIS installer (planning 17 A9).
; Install: a page with "Add canvas to PATH" (on by default), then canvas.exe puts its folder on the
; user PATH. Uninstall: canvas.exe disconnects every agent and takes its folder off PATH. An update
; (the old version uninstalled before the new one installs) touches neither.

!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh

  Var addPath
  Var addPathBox

  !macro customInit
    StrCpy $addPath ${BST_CHECKED}
  !macroend

  ; The page's functions live in this macro: electron-builder reads this file before MUI is loaded,
  ; and this macro expands after it, so MUI_HEADER_TEXT exists here.
  !macro customPageAfterChangeDir
    Page custom canvasPathPage canvasPathLeave

  Function canvasPathPage
    !insertmacro MUI_HEADER_TEXT "Command line" "Type canvas in any terminal to open a repo's canvas."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateCheckbox} 0 0 100% 12u "Add canvas to PATH"
    Pop $addPathBox
    ${NSD_SetState} $addPathBox $addPath
    ${NSD_CreateLabel} 12u 16u -12u 24u "Agents don't need it: Canvas Studio connects them on its first start."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function canvasPathLeave
    ${NSD_GetState} $addPathBox $addPath
  FunctionEnd
  !macroend

  !macro customInstall
    ${if} $addPath == ${BST_CHECKED}
      nsExec::Exec '"$INSTDIR\canvas.exe" path add'
      Pop $0
    ${endif}
  !macroend
!endif

!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\canvas.exe" disconnect'
    Pop $0
    nsExec::Exec '"$INSTDIR\canvas.exe" path remove'
    Pop $0
  ${endif}
!macroend

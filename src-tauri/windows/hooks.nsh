!macro NSIS_HOOK_PREINSTALL
  ; The files earlier versions shipped and this one doesn't. NSIS only overwrites, so an update would keep the bundled
  ; Node (node\, gone since 1.3.0-beta.19) and old app\ files (hashed web chunks of every earlier version). app\ holds only
  ; what the installer writes; settings and dashboard data live elsewhere. Only over an existing install.
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    RMDir /r "$INSTDIR\node"
    RMDir /r "$INSTDIR\app"
  ${EndIf}
!macroend

; Removes the coding agent hooks before uninstalling, so none is left pointing at a deleted sidegrid-agent.exe.
; Only when the app installed them (it keeps the marker file while they are on).
!macro NSIS_HOOK_PREUNINSTALL
  ${If} ${FileExists} "$APPDATA\${BUNDLEID}\agents-installed"
    nsExec::Exec '"$INSTDIR\sidegrid-agent.exe" remove-hooks'
    Pop $0
    Delete "$APPDATA\${BUNDLEID}\agents-installed"
  ${EndIf}
!macroend

; After uninstalling: the folders a version from before 1.3.0-beta.19 left behind.
!macro NSIS_HOOK_POSTUNINSTALL
  RMDir /r "$INSTDIR\node"
  RMDir /r "$INSTDIR\app"
!macroend

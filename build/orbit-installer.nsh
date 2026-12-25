; initMultiUser has already read InstallLocation for both scopes. Older ORBIT
; versions launch Setup without --updated, so detect a real installation too.
!ifndef BUILD_UNINSTALLER
Var orbitExistingScope
!endif
!macro customInit
  StrCpy $orbitExistingScope ""
  ${If} $hasPerUserInstallation == "1"
  ${AndIf} ${FileExists} "$perUserInstallationFolder\${APP_EXECUTABLE_FILENAME}"
    StrCpy $orbitExistingScope "user"
  ${EndIf}
  ${If} $hasPerMachineInstallation == "1"
  ${AndIf} ${FileExists} "$perMachineInstallationFolder\${APP_EXECUTABLE_FILENAME}"
    ${If} $orbitExistingScope == "user"
      ; In-app updates pass /D; manual Setup still offers a scope choice.
      StrCpy $orbitExistingScope ""
      ${If} ${isUpdated}
      ${AndIf} $INSTDIR == $perUserInstallationFolder
        StrCpy $hasPerMachineInstallation "0"
      ${EndIf}
    ${Else}
      StrCpy $orbitExistingScope "machine"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    ${If} $orbitExistingScope == "user"
      StrCpy $isForceCurrentInstall "1"
    ${ElseIf} $orbitExistingScope == "machine"
      StrCpy $isForceMachineInstall "1"
    ${EndIf}
  !endif
!macroend

; Replace the standard directory page so only fresh installs get a picker
; and the product subfolder is never appended to an existing custom path.
!macro customPageAfterChangeDir
  !include StrContains.nsh
  Function OrbitDirectoryPre
    ${If} ${isUpdated}
    ${OrIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Abort
    ${EndIf}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_PRE OrbitDirectoryPre
  !insertmacro MUI_PAGE_DIRECTORY

  Function OrbitPrepareDirectory
    ${IfNot} ${isUpdated}
    ${AndIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
      ${If} $0 == ""
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      ${EndIf}
    ${EndIf}
  FunctionEnd
  !define MUI_PAGE_CUSTOMFUNCTION_PRE OrbitPrepareDirectory
!macroend

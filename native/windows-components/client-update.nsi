Unicode true
RequestExecutionLevel user
SetCompressor /SOLID zlib
ManifestDPIAware true
Name "Raylane Client ${VERSION}"
OutFile "${OUTPUT}"
Icon "${ICON}"
BrandingText "Raylane Preview"
!include "MUI2.nsh"
!define MUI_ICON "${ICON}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
LangString Confirm ${LANG_ENGLISH} "Close Raylane Client before updating. Keep Server running. Update only Client to ${VERSION}?"
LangString Confirm ${LANG_SIMPCHINESE} "请先退出 Raylane 客户端，保持 Server 运行。仅将客户端更新至 ${VERSION}？"
LangString Done ${LANG_ENGLISH} "Client updated. You can now reopen Raylane Client."
LangString Done ${LANG_SIMPCHINESE} "客户端已更新，可以重新打开 Raylane 客户端。"
LangString Missing ${LANG_ENGLISH} "Install Raylane Preview first."
LangString Missing ${LANG_SIMPCHINESE} "请先安装 Raylane Preview。"
LangString StartFailed ${LANG_ENGLISH} "Could not start ClientUpdate.exe."
LangString StartFailed ${LANG_SIMPCHINESE} "无法启动客户端更新程序。"
Function .onInit
  ReadRegStr $INSTDIR HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\CoByte.Components.Preview" "InstallLocation"
  StrCmp $INSTDIR "" 0 +3
    MessageBox MB_ICONSTOP "$(Missing)"
    Abort
  MessageBox MB_OKCANCEL|MB_ICONQUESTION "$(Confirm)" IDOK +2
    Abort
FunctionEnd
Section
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\Stage"
  File "${ROOT}\client.json"
  File "${ROOT}\ClientUpdate.exe"
  SetOutPath "$PLUGINSDIR\Stage\Client"
  File /r "${ROOT}\Client\*"
  ClearErrors
  ExecWait '"$PLUGINSDIR\Stage\ClientUpdate.exe" --apply ${MANIFEST_SHA256}' $0
  IfErrors 0 +3
    MessageBox MB_ICONSTOP "$(StartFailed)"
    Goto failed
  StrCmp $0 0 done
  failed:
    SetErrorLevel 1
    Abort
  done:
  MessageBox MB_OK "$(Done)"
SectionEnd

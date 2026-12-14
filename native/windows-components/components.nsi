Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
SetOverwrite on
ManifestDPIAware true
Name "Raylane Preview ${VERSION}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Raylane Preview"
BrandingText "Raylane Preview"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CoByte.Components.Preview"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "x64.nsh"
!include "Sections.nsh"

Var Client
Var Server
Var MakeDesktop
Var LoginClient
Var LoginServer
Var ReplaceClient
Var ReplaceServer
Var HadClient
Var HadServer
Var Existing
Var BoxDesktop
Var BoxClient
Var BoxServer
Var BoxUpdateClient
Var BoxUpdateServer
Var SetupPhase

!define MUI_CUSTOMFUNCTION_ABORT ConfirmCancel
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckSelection
!insertmacro MUI_PAGE_COMPONENTS
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!insertmacro MUI_PAGE_DIRECTORY
Page custom ShowOptions SaveOptions
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\CoByte.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(StartAfter)"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishOptions
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
; Use the localized MUI question from our own cancellation handler.
!insertmacro MUI_INSERT
!define MUI_ABORTWARNING
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!include /CHARSET=UTF8 "installer-languages.nsh"

LangString NeedOne ${LANG_ENGLISH} "Select Client, Server or both. Use Uninstall to remove both components."
LangString NeedOne ${LANG_SIMPCHINESE} "请至少选择一项。要移除全部组件，请使用卸载程序。"
LangString ClientInfo ${LANG_ENGLISH} "Desktop app for local or remote connections. Requires no local Server."
LangString ClientInfo ${LANG_SIMPCHINESE} "桌面应用，可连接本机或远程环境。无需安装本地 Server。"
LangString ServerInfo ${LANG_ENGLISH} "Independent local Server with tray controls, Node and an offline preview browser."
LangString ServerInfo ${LANG_SIMPCHINESE} "独立后台服务，包含托盘控制、Node 和离线预览浏览器。"
LangString OptionsTitle ${LANG_ENGLISH} "Review installation"
LangString OptionsTitle ${LANG_SIMPCHINESE} "确认安装选项"
LangString OptionsInfo ${LANG_ENGLISH} "Unselected components will be removed. Your profile and projects will be preserved."
LangString OptionsInfo ${LANG_SIMPCHINESE} "未勾选的组件将被移除。用户数据和项目会保留。"
LangString DesktopText ${LANG_ENGLISH} "Create a Raylane Preview desktop shortcut"
LangString DesktopText ${LANG_SIMPCHINESE} "创建 Raylane Preview 桌面快捷方式"
LangString ClientLogin ${LANG_ENGLISH} "Start Client at sign-in"
LangString ClientLogin ${LANG_SIMPCHINESE} "登录 Windows 时启动 Client"
LangString ServerLogin ${LANG_ENGLISH} "Start Server at sign-in"
LangString ServerLogin ${LANG_SIMPCHINESE} "登录 Windows 时启动 Server"
LangString UpdateClient ${LANG_ENGLISH} "Update or repair Client (close Client first)"
LangString UpdateClient ${LANG_SIMPCHINESE} "更新或修复 Client（请先关闭客户端）"
LangString UpdateServer ${LANG_ENGLISH} "Update or repair Server (requires a safe stop)"
LangString UpdateServer ${LANG_SIMPCHINESE} "更新或修复 Server（需要安全停服）"
LangString StartAfter ${LANG_ENGLISH} "Start the selected components"
LangString StartAfter ${LANG_SIMPCHINESE} "启动所选组件"
LangString UseRegistered ${LANG_ENGLISH} "Modify the existing Preview in its registered folder."
LangString UseRegistered ${LANG_SIMPCHINESE} "请在已登记的预览版安装目录中修改组件。"
LangString NeedWindows ${LANG_ENGLISH} "This build requires 64-bit Windows and .NET Framework 4.8."
LangString NeedWindows ${LANG_SIMPCHINESE} "此版本需要 64 位 Windows 和 .NET Framework 4.8。"

; The UI and the extraction worker run concurrently. Do not start the helper
; while the user is deciding whether to discard the staged files.
Function ConfirmCancel
  ${If} $SetupPhase == "activating"
    Abort
  ${EndIf}
  StrCpy $SetupPhase "confirming"
  MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(MUI_TEXT_ABORTWARNING)" IDYES cancel
  StrCpy $SetupPhase ""
  Abort
  cancel:
  StrCpy $SetupPhase "cancelled"
FunctionEnd

Section -Stage
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 1
SectionEnd

Section "Client" ClientSection
  SetOutPath "$PLUGINSDIR\Stage\Client"
  File /r "${ROOT}\Client\*"
SectionEnd
Section "Server" ServerSection
  SetOutPath "$PLUGINSDIR\Stage\Server"
  File /r "${ROOT}\Server\*"
SectionEnd
Section -Activate
  Call ReadSelection
  SetOutPath "$PLUGINSDIR\Stage"
  File "${ROOT}\CoByte.exe"
  File "${ROOT}\Raylane.Launcher.exe"
  File "${ROOT}\bundle.json"
  WriteUninstaller "$PLUGINSDIR\Stage\Uninstall CoByte Preview.exe"
  SetOutPath "$PLUGINSDIR\Stage\Maintenance"
  File "${ROOT}\Maintenance\ComponentSetup.exe"
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 0
  ${DoWhile} $SetupPhase == "confirming"
    Sleep 50
  ${Loop}
  ${If} $SetupPhase == "cancelled"
    SetErrorLevel 1
    Quit
  ${EndIf}
  StrCpy $SetupPhase "activating"
  ClearErrors
  ExecWait '"$PLUGINSDIR\Stage\Maintenance\ComponentSetup.exe" apply "$INSTDIR" "$PLUGINSDIR\Stage" "$Client$Server$MakeDesktop$LoginClient$LoginServer$ReplaceClient$ReplaceServer"' $0
  StrCpy $SetupPhase ""
  ${If} ${Errors}
  ${OrIf} $0 != 0
    SetErrorLevel 1
    Abort
  ${EndIf}
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${ClientSection} "$(ClientInfo)"
  !insertmacro MUI_DESCRIPTION_TEXT ${ServerSection} "$(ServerInfo)"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "$(NeedWindows)"
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 528040
    MessageBox MB_ICONSTOP "$(NeedWindows)"
    Abort
  ${EndIf}
  InitPluginsDir
  StrCpy $MakeDesktop 1
  StrCpy $LoginClient 0
  StrCpy $LoginServer 0
  StrCpy $ReplaceClient 0
  StrCpy $ReplaceServer 0
  StrCpy $HadClient 0
  StrCpy $HadServer 0
  ReadRegStr $Existing HKCU "${KEY}" "InstallLocation"
  ${If} $Existing != ""
    StrCpy $INSTDIR $Existing
    ReadRegDWORD $HadClient HKCU "${KEY}" "ClientSelected"
    ReadRegDWORD $HadServer HKCU "${KEY}" "ServerSelected"
    ReadRegDWORD $MakeDesktop HKCU "${KEY}" "DesktopShortcut"
    ReadRegDWORD $LoginClient HKCU "${KEY}" "ClientLogin"
    ReadRegDWORD $LoginServer HKCU "${KEY}" "ServerLogin"
    ${If} $HadClient == 0
      !insertmacro UnselectSection ${ClientSection}
    ${EndIf}
    ${If} $HadServer == 0
      !insertmacro UnselectSection ${ServerSection}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function ReadSelection
  SectionGetFlags ${ClientSection} $0
  IntOp $Client $0 & ${SF_SELECTED}
  SectionGetFlags ${ServerSection} $0
  IntOp $Server $0 & ${SF_SELECTED}
FunctionEnd

Function CheckSelection
  Call ReadSelection
  ${If} $Client == 0
  ${AndIf} $Server == 0
    MessageBox MB_ICONEXCLAMATION "$(NeedOne)"
    Abort
  ${EndIf}
FunctionEnd

!macro Option ID Top Caption Value
  ${NSD_CreateCheckbox} 0 ${Top} 100% 14u "$(${Caption})"
  Pop $${ID}
  ${NSD_SetState} $${ID} $${Value}
!macroend

Function CheckDirectory
  ${If} $Existing != ""
  ${AndIf} $INSTDIR != $Existing
    MessageBox MB_ICONEXCLAMATION "$(UseRegistered)"
    Abort
  ${EndIf}
FunctionEnd

Function ShowOptions
  Call CheckSelection
  !insertmacro MUI_HEADER_TEXT "$(OptionsTitle)" "$(OptionsInfo)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 22u "$INSTDIR"
  Pop $0
  !insertmacro Option BoxDesktop 24u DesktopText MakeDesktop
  !insertmacro Option BoxClient 44u ClientLogin LoginClient
  !insertmacro Option BoxServer 64u ServerLogin LoginServer
  !insertmacro Option BoxUpdateClient 92u UpdateClient ReplaceClient
  !insertmacro Option BoxUpdateServer 112u UpdateServer ReplaceServer
  EnableWindow $BoxClient $Client
  EnableWindow $BoxServer $Server
  ${If} $Client == 0
  ${OrIf} $HadClient == 0
    ShowWindow $BoxUpdateClient ${SW_HIDE}
  ${EndIf}
  ${If} $Server == 0
  ${OrIf} $HadServer == 0
    ShowWindow $BoxUpdateServer ${SW_HIDE}
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function SaveOptions
  ${NSD_GetState} $BoxDesktop $MakeDesktop
  ${NSD_GetState} $BoxClient $LoginClient
  ${NSD_GetState} $BoxServer $LoginServer
  ${NSD_GetState} $BoxUpdateClient $ReplaceClient
  ${NSD_GetState} $BoxUpdateServer $ReplaceServer
FunctionEnd

Function FinishOptions
  ${If} $Existing != ""
    ${NSD_Uncheck} $mui.FinishPage.Run
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext current
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${ROOT}\Maintenance\ComponentSetup.exe"
  ClearErrors
  ExecWait '"$PLUGINSDIR\ComponentSetup.exe" remove "$INSTDIR"' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    SetErrorLevel 1
    Abort
  ${EndIf}
SectionEnd

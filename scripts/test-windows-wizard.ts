// @effect-diagnostics nodeBuiltinImport:off -- Isolated Windows installer test.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import {
  compileComponent,
  nativeDir,
  root,
  stageComponents,
  windowsInstallerCompiler,
} from "./lib/windows-components.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    "client-dir": { type: "string" },
    "server-dir": { type: "string" },
    makensis: { type: "string" },
    solid: { type: "boolean" },
  },
});
if (NodeProcess.platform !== "win32" || NodeProcess.arch !== "x64")
  throw new Error("Run the component wizard test on Windows x64.");
if (!values["client-dir"] || !values["server-dir"])
  throw new Error("Supply --client-dir and --server-dir with extracted standalone builds.");

// Only the lab compiler sees these substitutions. The real wizard reads HKCU and
// starts the installed app. Here it receives a snapshot of TestShell's private hive.
function wizardSource() {
  const source = NodeFS.readFileSync(NodePath.join(nativeDir, "components.nsi"), "utf8");
  const snapshot: string[] = [];
  const script = source
    .replace(
      /ReadReg(?:Str|DWORD) (\$\w+) HKCU "\$\{KEY\}" "(\w+)"/g,
      (_, variable: string, field: string) => {
        snapshot.push(field);
        return "ReadEnvStr " + variable + ' "LAB_' + field + '"';
      },
    )
    .replace(/^InstallDir .*$/m, 'InstallDir "$TEMP\\Preview"')
    .replace(
      "Function .onInit",
      'Function .onInit\n  ReadEnvStr $INSTDIR "LAB_Target"\n  StrCmp $INSTDIR "" 0 +2\n  Abort',
    )
    .replace(
      '!define MUI_FINISHPAGE_RUN "$INSTDIR\\Raylane.exe"',
      "!define MUI_FINISHPAGE_RUN\n!define MUI_FINISHPAGE_RUN_FUNCTION RecordLaunch",
    );
  if (
    snapshot.join() !==
      "InstallLocation,ClientSelected,ServerSelected,DesktopShortcut,ClientLogin,ServerLogin" ||
    script.includes("HKCU") ||
    !script.includes('"LAB_Target"') ||
    !script.includes("MUI_FINISHPAGE_RUN_FUNCTION RecordLaunch") ||
    script.includes('"$INSTDIR\\Raylane.exe"')
  )
    throw new Error("Unexpected wizard integration. Update the lab adapter before running setup.");
  const compression = values.solid
    ? script
    : script
        .replace("SetCompressor /SOLID lzma", "SetCompress off")
        .replace("SetCompressorDictSize 32", "");
  return (
    compression +
    [
      "",
      "Function RecordLaunch",
      '  FileOpen $0 "$TEMP\\launch-count" a',
      "  FileSeek $0 0 END",
      '  FileWrite $0 "1"',
      "  FileClose $0",
      "FunctionEnd",
      "",
    ].join("\n")
  );
}

const make = windowsInstallerCompiler(values.makensis);
const workspace = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-wizard-"));
const stage = NodePath.join(workspace, "stage");
const runner = NodePath.join(workspace, "WizardTests.exe");
const setup = NodePath.join(workspace, "TestSetup.exe");
const script = NodePath.join(workspace, "test.nsi");
const version = "0.1.0-lab.1";
try {
  NodeFS.writeFileSync(script, wizardSource());
  NodeFS.copyFileSync(
    NodePath.join(nativeDir, "installer-languages.nsh"),
    NodePath.join(workspace, "installer-languages.nsh"),
  );
  stageComponents(
    stage,
    NodePath.resolve(values["client-dir"]),
    NodePath.resolve(values["server-dir"]),
    version,
    true,
  );
  compileComponent(
    runner,
    ["tests/PrivateDesktop", "tests/WizardTests"],
    true,
    "Raylane.Components.WizardTests",
  );
  NodeChildProcess.execFileSync(
    make,
    [
      "/V2",
      "/INPUTCHARSET",
      "UTF8",
      "/DROOT=" + stage,
      "/DOUTPUT=" + setup,
      "/DVERSION=" + version,
      "/DICON=" + NodePath.join(root, BRAND_ASSET_PATHS.clientWindowsIconIco),
      script,
    ],
    { windowsHide: true, stdio: "inherit" },
  );
  for (const selection of ["Client", "Server", "Both"]) {
    const lab = NodePath.join(workspace, selection);
    const temp = NodePath.join(lab, "Temp");
    NodeFS.mkdirSync(temp, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(lab, ".component-lab"), "");
    NodeChildProcess.execFileSync(runner, [selection], {
      cwd: lab,
      stdio: "inherit",
      windowsHide: true,
      env: {
        ...NodeProcess.env,
        TEMP: temp,
        TMP: temp,
        RAYLANE_COMPONENT_LAB: lab,
        RAYLANE_HOME: NodePath.join(lab, ".raylane"),
        LAB_Target: NodePath.join(lab, "中文 Preview"),
      },
    });
  }
} finally {
  NodeFS.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

// @effect-diagnostics nodeBuiltinImport:off -- Windows packaging runs directly in the pinned Node binary.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as Asar from "@electron/asar";
import { previewBrowserRelease } from "@raylane/shared/previewBrowserRelease";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@raylane/contracts";
import { verifyServerPlugins, verifyStandaloneFiles } from "./standalone-payload.ts";
import { BRAND_ASSET_PATHS } from "./brand-assets.ts";

export const root = NodePath.resolve(import.meta.dirname, "../..");
export const nativeDir = NodePath.join(root, "native/windows-components");

export function windowsInstallerCompiler(explicit?: string) {
  const cache = NodePath.join(NodeProcess.env.LOCALAPPDATA ?? "", "electron-builder/Cache");
  const make =
    explicit ??
    NodeProcess.env.MAKENSIS ??
    NodeFS.globSync("nsis-*/**/makensis.exe", { cwd: cache })
      .map((item) => NodePath.join(cache, item))
      .find((file) => NodeFS.existsSync(NodePath.join(NodePath.dirname(file), "Include/MUI2.nsh")));
  if (!make) throw new Error("Specify --makensis with the local NSIS compiler.");
  return make;
}

function files(dir: string) {
  return NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isSymbolicLink()) throw new Error("Unexpected link in Windows payload.");
      return entry.isFile()
        ? [
            NodePath.relative(dir, NodePath.join(entry.parentPath, entry.name)).replaceAll(
              "\\",
              "/",
            ),
          ]
        : [];
    })
    .toSorted();
}

const compiler = () => {
  if (NodeProcess.env.RAYLANE_CSC) return NodeProcess.env.RAYLANE_CSC;
  for (const edition of ["Professional", "Enterprise", "Community", "BuildTools"]) {
    const path = NodePath.join(
      NodeProcess.env.ProgramFiles ?? "C:\\Program Files",
      "Microsoft Visual Studio",
      "2022",
      edition,
      "MSBuild/Current/Bin/Roslyn/csc.exe",
    );
    if (NodeFS.existsSync(path)) return path;
  }
  const tools = NodePath.join(
    NodeProcess.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft Visual Studio/2022/BuildTools/MSBuild/Current/Bin/Roslyn/csc.exe",
  );
  if (NodeFS.existsSync(tools)) return tools;
  throw new Error("Set RAYLANE_CSC to Visual Studio's Roslyn csc.exe for .NET Framework.");
};

export function compileComponent(
  target: string,
  sources: readonly string[],
  lab = false,
  main?: string,
) {
  const strings = NodePath.join(nativeDir, "strings.json");
  const args = [
    "/nologo",
    "/deterministic+",
    "/platform:x64",
    "/optimize",
    "/langversion:latest",
    main ? "/target:exe" : "/target:winexe",
    "/out:" + target,
    "/r:System.Windows.Forms.dll",
    "/r:System.Drawing.dll",
    "/r:System.Security.dll",
    "/r:System.Web.Extensions.dll",
    "/r:Microsoft.CSharp.dll",
    "/r:System.Management.dll",
    "/win32icon:" + NodePath.join(root, BRAND_ASSET_PATHS.clientWindowsIconIco),
    "/resource:" + strings + ",strings.json",
    ...(main ? ["/main:" + main] : []),
    ...(lab
      ? [
          "/define:COMPONENT_TEST",
          ...(sources.includes("ServerManager") ? ["/define:COMPONENT_SERVER"] : []),
        ]
      : []),
    ...[
      "Installation",
      "Registration",
      "UserInterface",
      ...sources,
      ...(lab ? ["tests/TestShell"] : []),
    ].map((source) => source + ".cs"),
  ];
  NodeChildProcess.execFileSync(compiler(), args, {
    cwd: nativeDir,
    windowsHide: true,
    stdio: "inherit",
  });
}

function compileStartup(target: string) {
  const sdk = NodePath.join(
    NodeProcess.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Windows Kits/10/bin",
  );
  const rc =
    NodeProcess.env.RC ??
    NodeFS.globSync("*/x64/rc.exe", { cwd: sdk })
      .sort()
      .map((name) => NodePath.join(sdk, name))
      .at(-1);
  if (!rc) throw new Error("Install the Windows SDK or set RC to the resource compiler.");
  const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-startup-"));
  try {
    const icon = NodePath.join(root, BRAND_ASSET_PATHS.clientWindowsIconIco).replaceAll("\\", "/");
    NodeFS.writeFileSync(NodePath.join(tmp, "icon.rc"), '1 ICON "' + icon + '"\n');
    const options = { cwd: tmp, windowsHide: true, stdio: "inherit" } as const;
    NodeChildProcess.execFileSync(rc, ["/nologo", "/c65001", "icon.rc"], options);
    NodeChildProcess.execFileSync(
      "rustc",
      [
        NodePath.join(nativeDir, "startup.rs"),
        "--edition=2021",
        "--target",
        "x86_64-pc-windows-msvc",
        "-O",
        "-C",
        "panic=abort",
        "-C",
        "debuginfo=0",
        "-C",
        "link-arg=icon.res",
        "-o",
        "entry.exe",
      ],
      options,
    );
    NodeFS.copyFileSync(NodePath.join(tmp, "entry.exe"), target);
  } finally {
    NodeFS.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

function digest(path: string) {
  return NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex");
}
function checkArchitecture(path: string) {
  const buffer = Buffer.alloc(4096);
  const fd = NodeFS.openSync(path, "r");
  try {
    NodeFS.readSync(fd, buffer);
  } finally {
    NodeFS.closeSync(fd);
  }
  const pe = buffer.readUInt32LE(60);
  if (
    buffer.toString("ascii", 0, 2) !== "MZ" ||
    buffer.readUInt32LE(pe) !== 0x4550 ||
    buffer.readUInt16LE(pe + 4) !== 0x8664
  )
    throw new Error("Expected a Windows x64 executable at " + path);
}

export function indexComponent(path: string, role: "Client" | "Server", lab: boolean) {
  const client = role === "Client";
  const names = files(path);
  const archive = NodePath.join(path, "resources/app.asar");
  const metadata = JSON.parse(
    client
      ? Asar.extractFile(archive, "package.json").toString("utf8")
      : NodeFS.readFileSync(NodePath.join(path, "package.json"), "utf8"),
  ) as {
    name: string;
    version: string;
    component?: { protocol: number; control: number; previewBrowser?: "on-demand" };
  };
  const component =
    metadata.component ??
    (lab ? { protocol: ORCHESTRATION_PROTOCOL_VERSION, control: 1 } : undefined);
  if (
    metadata.name !== (client ? "raylane-client" : "raylane-server") ||
    !component ||
    component.protocol !== ORCHESTRATION_PROTOCOL_VERSION ||
    component.control !== 1 ||
    !/^\d+\.\d+\.\d+(?:-[0-9a-zA-Z.-]+)?$/.test(metadata.version)
  )
    throw new Error("Incompatible " + role + " build. Use the current standalone build scripts.");
  if (client) {
    const [entry, duplicate] = names.filter((name) => name === "Raylane Client.exe");
    if (!entry || duplicate) throw new Error("Expected one desktop client executable.");
    checkArchitecture(NodePath.join(path, entry));
    verifyStandaloneFiles("desktop", Asar.listPackage(archive, { isPack: false }));
    if (
      names.some((name) =>
        /(^|\/)(?:server\.asar|node\.exe|app-update\.yml|bundled-plugins|bin\.mjs|chrome-headless-shell-.*\.zip)(?:\/|$)/i.test(
          name,
        ),
      )
    )
      throw new Error("Unexpected host files or update feed in Client.");
  } else {
    checkArchitecture(NodePath.join(path, "runtime/node.exe"));
    const onDemand = component.previewBrowser === "on-demand";
    verifyStandaloneFiles("server", names, onDemand ? "on-demand" : "bundled");
    verifyServerPlugins(NodePath.join(path, "server", "bundled-plugins"), metadata.version);
    if (!onDemand) {
      const browser = previewBrowserRelease("win32", "x64");
      if (
        !browser ||
        digest(NodePath.join(path, "server", NodePath.basename(browser.url))) !== browser.sha256
      )
        throw new Error("The offline browser does not match the pinned release.");
    }
  }
  const indexPath = NodePath.join(path, "files.sha256");
  const listing =
    names.map((name) => digest(NodePath.join(path, name)) + "  " + name).join("\n") + "\n";
  NodeFS.writeFileSync(indexPath, listing, { flag: "wx" });
  const hash = digest(indexPath);
  return {
    version: metadata.version,
    protocol: component.protocol,
    control: component.control,
    digest: hash,
    directory: metadata.version + "-" + hash.slice(0, 16),
  };
}
export const managerSources = [
  "LocalHost",
  "ManagerChannel",
  "ServerCompatibility",
  "ServerManager",
  "ServiceControl",
];
export const setupSources = ["PayloadFiles", "ServerCompatibility", "Maintenance"];

export function stageComponents(
  stage: string,
  client: string,
  server: string,
  version: string,
  lab = false,
) {
  if (NodeFS.existsSync(stage)) throw new Error("Use a new component staging directory.");
  if (!/^\d+\.\d+\.\d+(?:-[0-9a-zA-Z.-]+)?$/.test(version))
    throw new Error("Invalid package version.");
  const clientPath = NodePath.join(stage, "Client");
  const serverPath = NodePath.join(stage, "Server");
  const launcher = NodePath.join(stage, "Raylane.exe");
  const helper = NodePath.join(stage, "Maintenance/ComponentSetup.exe");
  NodeFS.mkdirSync(NodePath.dirname(helper), { recursive: true });
  for (const [from, to] of [
    [client, clientPath],
    [server, serverPath],
  ] as const) {
    files(from);
    NodeFS.cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
  }
  const launcherWorker = NodePath.join(stage, "Raylane.Launcher.exe");
  compileStartup(launcher);
  NodeFS.copyFileSync(launcher, NodePath.join(serverPath, "RaylaneServer.exe"));
  compileComponent(launcherWorker, ["Launcher"], lab);
  compileComponent(helper, setupSources, lab);
  compileComponent(NodePath.join(serverPath, "Raylane.Server.exe"), managerSources, lab);
  const bundle = {
    schema: 1,
    version,
    launcher: digest(launcher),
    launcherWorker: digest(launcherWorker),
    maintenance: digest(helper),
    client: indexComponent(clientPath, "Client", lab),
    server: indexComponent(serverPath, "Server", lab),
  };
  NodeFS.writeFileSync(
    NodePath.join(stage, "bundle.json"),
    JSON.stringify(bundle, null, 2) + "\n",
    { flag: "wx" },
  );
  return bundle;
}

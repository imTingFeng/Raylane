// @effect-diagnostics nodeBuiltinImport:off -- Local Windows build and installer assembly.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import {
  clientDirTrustsLocalUiKey,
  resolveComponentLocalHotOptions,
  serverDirTrustsLocalHotKey,
} from "./lib/local-hot-update.ts";
import {
  nativeDir,
  root,
  stageComponents,
  windowsInstallerCompiler,
} from "./lib/windows-components.ts";
import { localUiKey } from "./raylane-ui.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    "output-dir": { type: "string", default: "release/components" },
    "build-version": { type: "string" },
    "client-dir": { type: "string" },
    "server-dir": { type: "string" },
    "browser-archive": { type: "string" },
    slim: { type: "boolean" },
    "keep-unpacked": { type: "boolean" },
    "no-local-ui": { type: "boolean" },
    "no-local-hot": { type: "boolean" },
    makensis: { type: "string" },
  },
});
const version = values["build-version"];
if (values.slim && (values["browser-archive"] !== undefined || values["server-dir"] !== undefined))
  throw new Error(
    "--slim requires a fresh server build without --browser-archive or --server-dir.",
  );
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9a-zA-Z.-]+)?$/.test(version))
  throw new Error("Specify --build-version with a valid local build version.");
if (NodeProcess.platform !== "win32" || NodeProcess.arch !== "x64")
  throw new Error("Build on Windows x64.");
const out = NodePath.resolve(values["output-dir"]);
const name = "Raylane-" + version + "-win-x64";
const destination = NodePath.join(out, name + ".exe");
if (NodeFS.existsSync(destination) || NodeFS.existsSync(NodePath.join(out, name)))
  throw new Error("Choose a new version or directory.");
const make = windowsInstallerCompiler(values.makensis);
const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-components-"));
const stage = NodePath.join(tmp, "stage");
const localHotOptions = resolveComponentLocalHotOptions(version, values);
const build = (kind: "desktop" | "server") => {
  const dir = kind === "desktop" ? values["client-dir"] : values["server-dir"];
  if (dir) return NodePath.resolve(dir);
  const args = [
    "scripts/build-standalone.ts",
    kind,
    "--build-version",
    version,
    "--output-dir",
    tmp,
    "--keep-unpacked",
  ];
  if (kind === "desktop" && localHotOptions.localUi) args.push("--local-ui");
  if (kind === "server" && localHotOptions.localHot) args.push("--local-hot");
  if (kind === "server" && values["browser-archive"])
    args.push("--browser-archive", NodePath.resolve(values["browser-archive"]));
  if (kind === "server" && values.slim) args.push("--slim");
  NodeChildProcess.execFileSync(NodeProcess.execPath, args, {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
  return NodePath.join(
    tmp,
    "Raylane-" + (kind === "desktop" ? "Client" : "Server") + "-" + version + "-win-x64",
  );
};
try {
  const clientDir = build("desktop");
  const serverDir = build("server");
  if (localHotOptions.localUi && !clientDirTrustsLocalUiKey(clientDir, localUiKey())) {
    throw new Error(
      `Client build for local preview ${version} does not trust the current local UI key. Rebuild Client with --local-ui or pass --no-local-ui.`,
    );
  }
  if (localHotOptions.localHot && !serverDirTrustsLocalHotKey(serverDir, localUiKey())) {
    throw new Error(
      `Server build for local preview ${version} does not trust the current local hot key. Rebuild Server with --local-hot or pass --no-local-hot.`,
    );
  }
  const bundle = stageComponents(stage, clientDir, serverDir, version);
  const setup = NodePath.join(tmp, name + ".exe");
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
      NodePath.join(nativeDir, "components.nsi"),
    ],
    { stdio: "inherit", windowsHide: true },
  );
  NodeFS.mkdirSync(out, { recursive: true });
  if (values["keep-unpacked"])
    NodeFS.cpSync(stage, NodePath.join(out, name), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  NodeFS.copyFileSync(setup, destination, NodeFS.constants.COPYFILE_EXCL);
  NodeProcess.stdout.write(
    "Created " +
      destination +
      " (Client " +
      bundle.client.version +
      ", Server " +
      bundle.server.version +
      ")\n",
  );
} finally {
  NodeFS.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}

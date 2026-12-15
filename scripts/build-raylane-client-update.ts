// @effect-diagnostics nodeBuiltinImport:off -- Local Client-only installer assembly.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Asar from "@electron/asar";
import { localUiKey } from "./raylane-ui.ts";
import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import {
  compileComponent,
  indexComponent,
  nativeDir,
  root,
  setupSources,
  windowsInstallerCompiler,
} from "./lib/windows-components.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    "build-version": { type: "string", default: "0.1.0-local.27" },
    "output-dir": { type: "string", default: "release/client-updates" },
    "client-dir": { type: "string" },
  },
});
const version = values["build-version"];
if (!/^\d+\.\d+\.\d+-local\.\d+$/.test(version))
  throw new Error("Expected a local preview version.");
const output = NodePath.resolve(values["output-dir"]);
const artifact = NodePath.join(output, "Raylane-Client-Update-" + version + "-win-x64.exe");
if (NodeFS.existsSync(artifact)) throw new Error("Choose a new version or directory.");
const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-client-"));
const options = { cwd: root, stdio: "inherit", windowsHide: true } as const;
try {
  if (!values["client-dir"])
    NodeChildProcess.execFileSync(
      NodeProcess.execPath,
      [
        "scripts/build-standalone.ts",
        "desktop",
        "--local-ui",
        "--build-version",
        version,
        "--output-dir",
        temp,
        "--keep-unpacked",
        "--unpacked-only",
      ],
      options,
    );
  const dir = values["client-dir"] ?? NodePath.join(temp, "Raylane-Client-" + version + "-win-x64");
  const stage = NodePath.join(temp, "stage");
  const client = NodePath.join(stage, "Client");
  NodeFS.cpSync(dir, client, { recursive: true, force: false, errorOnExist: true });
  const payload = indexComponent(client, "Client", false);
  const main = Asar.extractFile(
    NodePath.join(client, "resources/app.asar"),
    NodePath.join("apps", "desktop", "dist-electron-client", "main.cjs"),
  );
  if (!main.includes(localUiKey()))
    throw new Error("Client does not trust the current local UI key.");
  if (payload.version !== version) throw new Error("Client version mismatch.");
  NodeFS.writeFileSync(NodePath.join(stage, "client.json"), JSON.stringify(payload));
  compileComponent(NodePath.join(stage, "ClientUpdate.exe"), setupSources);
  const setup = NodePath.join(temp, "update.exe");
  NodeChildProcess.execFileSync(
    windowsInstallerCompiler(),
    [
      "/V2",
      "/INPUTCHARSET",
      "UTF8",
      "/DROOT=" + stage,
      "/DOUTPUT=" + setup,
      "/DVERSION=" + version,
      "/DICON=" + NodePath.join(root, BRAND_ASSET_PATHS.clientWindowsIconIco),
      NodePath.join(nativeDir, "client-update.nsi"),
    ],
    options,
  );
  NodeFS.mkdirSync(output, { recursive: true });
  NodeFS.copyFileSync(setup, artifact, NodeFS.constants.COPYFILE_EXCL);
  NodeProcess.stdout.write("Created " + artifact + "\n");
} finally {
  NodeFS.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}

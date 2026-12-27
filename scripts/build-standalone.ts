// @effect-diagnostics nodeBuiltinImport:off -- Local distribution builds run directly in Node.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeUtil from "node:util";
import * as Asar from "@electron/asar";
import JSZip from "jszip";
import { localUiKey } from "./raylane-ui.ts";
import { isLocalPreviewVersion } from "./lib/local-hot-update.ts";

import rootPackage from "../package.json" with { type: "json" };
import desktopPackage from "../apps/desktop/package.json" with { type: "json" };
import serverPackage from "../apps/server/package.json" with { type: "json" };
import webPackage from "../apps/web/package.json" with { type: "json" };
import { previewBrowserRelease } from "@raylane/shared/previewBrowserRelease";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@raylane/contracts";
import { BRAND_ASSET_PATHS } from "./lib/brand-assets.ts";
import {
  copyRuntimeTree,
  stageWindowsDependencies,
  verifyStandaloneFiles,
  verifyServerPlugins,
  type Distribution,
} from "./lib/standalone-payload.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const app = (name: string) => NodePath.join(root, "apps", name);
const desktopRequire = NodeModule.createRequire(NodePath.join(app("desktop"), "package.json"));
const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    "output-dir": { type: "string", default: "release/standalone" },
    "build-version": { type: "string" },
    "browser-archive": { type: "string" },
    slim: { type: "boolean" },
    "keep-unpacked": { type: "boolean" },
    "local-ui": { type: "boolean" },
    "local-hot": { type: "boolean" },
    "unpacked-only": { type: "boolean" },
  },
});
const [kind] = positionals;
if (positionals.length !== 1 || (kind !== "server" && kind !== "web" && kind !== "desktop")) {
  throw new Error("Expected one standalone target: server, desktop or web.");
}
if (kind !== "web" && (NodeProcess.platform !== "win32" || NodeProcess.arch !== "x64")) {
  throw new Error("Windows distributions require a Windows x64 build host.");
}
if (kind === "server" && NodeProcess.versions.node !== rootPackage.engines.node) {
  throw new Error(
    `Run the host build with the pinned Windows Node ${rootPackage.engines.node} binary and its adjacent LICENSE.`,
  );
}
if (kind !== "server" && values["browser-archive"])
  throw new Error("--browser-archive is server-only.");
if (values.slim && (kind !== "server" || values["browser-archive"] !== undefined))
  throw new Error("--slim requires a server build without --browser-archive.");
if (kind === "web" && values["keep-unpacked"])
  throw new Error("--keep-unpacked requires a Windows target.");
if (values["unpacked-only"] && (kind !== "desktop" || !values["keep-unpacked"]))
  throw new Error("--unpacked-only requires desktop --keep-unpacked.");
const version =
  values["build-version"] ??
  { server: serverPackage, desktop: desktopPackage, web: webPackage }[kind].version;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)) {
  throw new Error("Expected a product version such as 1.2.3 or 1.2.3-preview.1.");
}
const output = NodePath.resolve(values["output-dir"]);
if (values["local-ui"] && (kind !== "desktop" || !isLocalPreviewVersion(version)))
  throw new Error("--local-ui requires a local preview desktop version.");
if (values["local-hot"] && (kind !== "server" || !isLocalPreviewVersion(version)))
  throw new Error("--local-hot requires a local preview server version.");
const filename = {
  server: `Raylane-Server-${version}-win-x64.zip`,
  desktop: `Raylane-Client-Setup-${version}-win-x64.exe`,
  web: `Raylane-Web-${version}.zip`,
}[kind];
const artifact = NodePath.join(output, filename);
if (NodeFS.existsSync(artifact))
  throw new Error(`Refusing to overwrite ${artifact}. Use a new version or output directory.`);

const run = (args: string[], cwd: string, extraEnv: NodeJS.ProcessEnv = {}) => {
  NodeChildProcess.execFileSync(NodeProcess.execPath, args, {
    cwd,
    env: { ...NodeProcess.env, APP_VERSION: version, ...extraEnv },
    windowsHide: true,
    stdio: "inherit",
  });
};

function writeJson(path: string, value: unknown) {
  NodeFS.writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

async function buildZip(target: Distribution, directory: string, destination: string) {
  const files = NodeFS.readdirSync(directory, { recursive: true, encoding: "utf8" }).filter(
    (name) => NodeFS.statSync(NodePath.join(directory, name)).isFile(),
  );
  verifyStandaloneFiles(target, files, values.slim ? "on-demand" : "bundled");
  const zip = new JSZip();
  for (const name of files.toSorted()) {
    const stream = NodeFS.createReadStream(NodePath.join(directory, name));
    zip.file(name.replaceAll("\\", "/"), stream, {
      compression: name.endsWith(".zip") ? "STORE" : "DEFLATE",
    });
  }
  await NodeStreamPromises.pipeline(
    zip.generateNodeStream({ streamFiles: true, compressionOptions: { level: 4 } }),
    NodeFS.createWriteStream(destination, { flags: "wx" }),
  );
}

async function bundleBrowser(directory: string) {
  const release = previewBrowserRelease("win32", "x64");
  if (!release) throw new Error("No pinned Windows headless browser release.");
  const local = values["browser-archive"];
  const file = NodePath.join(directory, NodePath.basename(release.url));
  if (local) {
    NodeFS.copyFileSync(local, file);
  } else {
    NodeProcess.stdout.write(
      `Fetching Chrome for Testing ${release.version}. Use --browser-archive for offline builds.\n`,
    );
    // @effect-diagnostics-next-line globalFetch:off -- Standalone Node packaging has no service layer.
    const response = await fetch(release.url, { signal: AbortSignal.timeout(15 * 60_000) });
    if (!response.ok || !response.body)
      throw new Error(`Browser download failed: HTTP ${response.status}`);
    await NodeStreamPromises.pipeline(response.body, NodeFS.createWriteStream(file));
  }
  const hash = NodeCrypto.createHash("sha256");
  for await (const bytes of NodeFS.createReadStream(file)) hash.update(bytes);
  if (NodeFS.statSync(file).size !== release.bytes || hash.digest("hex") !== release.sha256) {
    throw new Error(
      `The archive did not match the pinned browser ${release.version} (${release.platform}).`,
    );
  }
}

async function buildHost(stage: string, destination: string) {
  const runtime = NodePath.join(stage, "runtime");
  const server = NodePath.join(stage, "server");
  NodeFS.mkdirSync(runtime);
  NodeFS.mkdirSync(server);
  NodeFS.copyFileSync(NodeProcess.execPath, NodePath.join(runtime, "node.exe"));
  NodeFS.copyFileSync(
    NodePath.join(NodePath.dirname(NodeProcess.execPath), "LICENSE"),
    NodePath.join(runtime, "LICENSE"),
  );
  if (!values.slim) await bundleBrowser(server);
  run(["--run", "build:server"], root, {
    RAYLANE_SERVER_HOT_KEY: values["local-hot"] ? localUiKey() : "",
    RAYLANE_SERVER_HOT_VERSION: values["local-hot"] ? version : "",
  });
  copyRuntimeTree(NodePath.join(app("server"), "dist-server"), server);
  const bundled = NodePath.join(server, "bundled-plugins");
  copyRuntimeTree(NodePath.join(app("desktop"), "bundled-plugins"), bundled);
  const catalog =
    NodeProcess.env.RAYLANE_PLUGIN_REGISTRY_DIR || NodePath.join(root, "release/plugins");
  if (
    NodeProcess.env.RAYLANE_PLUGIN_REGISTRY_DIR ||
    NodeFS.existsSync(NodePath.join(catalog, "registry.json"))
  ) {
    for (const file of ["registry.json", "registry-public.pem"]) {
      NodeFS.copyFileSync(NodePath.join(catalog, file), NodePath.join(bundled, file));
    }
  }
  verifyServerPlugins(bundled, version);
  const dependencies = stageWindowsDependencies("server", app("server"), stage);
  writeJson(NodePath.join(stage, "package.json"), {
    name: "raylane-server",
    component: {
      control: 1,
      protocol: ORCHESTRATION_PROTOCOL_VERSION,
      ...(values.slim ? { previewBrowser: "on-demand" } : {}),
    },
    private: true,
    version,
    dependencies,
  });
  for (const name of ["raylane", "serve"]) {
    const command = name === "serve" ? " serve" : "";
    NodeFS.writeFileSync(
      NodePath.join(stage, name + ".cmd"),
      [
        "@echo off",
        "setlocal",
        'if not defined RAYLANE_HOME set "RAYLANE_HOME=%USERPROFILE%\\.raylane\\server"',
        'set "PATH=%~dp0runtime;%PATH%"',
        '"%~dp0runtime\\node.exe" "%~dp0server\\bin.mjs"' + command + " %*",
        "exit /b %errorlevel%",
        "",
      ].join("\r\n"),
    );
  }
  NodeChildProcess.execFileSync(
    NodePath.join(runtime, "node.exe"),
    [
      "-e",
      "for (const name of ['node-pty','playwright-core','@napi-rs/keyring','sharp','ffi-rs','esbuild']) require(name);",
    ],
    { cwd: stage, stdio: "inherit", windowsHide: true, env: { ...NodeProcess.env, NODE_PATH: "" } },
  );
  const actualVersion = NodeChildProcess.execFileSync(
    NodePath.join(runtime, "node.exe"),
    ["server/bin.mjs", "--version"],
    {
      cwd: stage,
      encoding: "utf8",
      windowsHide: true,
      env: {
        ...NodeProcess.env,
        NODE_PATH: "",
        RAYLANE_HOME: NodePath.join(stage, "..", "check-home"),
      },
    },
  ).trim();
  if (actualVersion !== `raylane v${version}`)
    throw new Error(`Unexpected host version: ${actualVersion}`);
  await buildZip("server", stage, destination);
  if (values["keep-unpacked"]) {
    NodeFS.cpSync(stage, NodePath.join(output, `Raylane-Server-${version}-win-x64`), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  }
}

function stageWeb(directory: string) {
  copyRuntimeTree(NodePath.join(app("web"), "dist-client"), directory);
  const assets = NodePath.join(directory, "assets");
  const matchesVersion = NodeFS.readdirSync(assets).some((name) => {
    if (!name.endsWith(".js")) return false;
    const source = NodeFS.readFileSync(NodePath.join(assets, name), "utf8");
    return ['"', "'", "`"].some((quote) => source.includes(quote + version + quote));
  });
  if (!matchesVersion) throw new Error(`The Web bundle does not contain version ${version}.`);
  writeJson(NodePath.join(directory, "raylane-client.json"), { version });
}

function buildInstaller(stage: string, temp: string) {
  run(["--run", "build:client:desktop"], root, {
    RAYLANE_LOCAL_UI_KEY: values["local-ui"] ? localUiKey() : "",
  });
  const entry = "apps/desktop/dist-electron-client";
  copyRuntimeTree(
    NodePath.join(app("desktop"), "dist-electron-client"),
    NodePath.join(stage, entry),
  );
  stageWeb(NodePath.join(stage, "apps/web/dist-client"));
  const dependencies = stageWindowsDependencies("desktop", app("desktop"), stage);
  const { productName, appId } = desktopPackage.clientOnly;
  writeJson(NodePath.join(stage, "package.json"), {
    name: "raylane-client",
    component: { control: 1, protocol: ORCHESTRATION_PROTOCOL_VERSION },
    productName,
    version,
    private: true,
    description: "Raylane desktop client for independent servers",
    author: "Raylane",
    main: entry + "/boot.cjs",
    dependencies,
  });
  const electronDir = NodePath.dirname(desktopRequire.resolve("electron/package.json"));
  const electronVersion = NodeFS.readFileSync(
    NodePath.join(electronDir, "dist/version"),
    "utf8",
  ).trim();
  const config = NodePath.join(temp, "client-builder.json");
  const out = NodePath.join(temp, "out");
  // electron-builder retains the welcome app for a custom unpacked distribution.
  const electronDist = NodePath.join(temp, "electron");
  NodeFS.cpSync(NodePath.join(electronDir, "dist"), electronDist, {
    recursive: true,
    filter: (file) => NodePath.basename(file) !== "default_app.asar",
  });
  const icon = NodePath.join(root, BRAND_ASSET_PATHS.clientWindowsIconIco);
  writeJson(config, {
    appId,
    productName,
    electronVersion,
    electronDist,
    directories: { output: out },
    artifactName: filename,
    asar: true,
    asarUnpack: ["**/*.node", "**/*.dll"],
    npmRebuild: false,
    extraResources: [{ from: icon, to: "icon.ico" }],
    win: {
      icon,
      signExecutable: false,
    },
    nsis: { oneClick: false, perMachine: false, runAfterFinish: false, differentialPackage: false },
    publish: null,
  });
  run(
    [
      desktopRequire.resolve("electron-builder/cli.js"),
      "--win",
      ...(values["unpacked-only"] ? ["--dir"] : ["nsis"]),
      "--x64",
      "--publish",
      "never",
      "--config",
      config,
    ],
    stage,
    { CSC_IDENTITY_AUTO_DISCOVERY: "false" },
  );
  const unpacked = NodePath.join(out, "win-unpacked");
  const resources = NodePath.join(unpacked, "resources");
  verifyStandaloneFiles(
    "desktop",
    Asar.listPackage(NodePath.join(resources, "app.asar"), { isPack: false }),
  );
  if (
    !NodeFS.existsSync(NodePath.join(unpacked, productName + ".exe")) ||
    NodeFS.readdirSync(resources).some((name) =>
      /^(?:server\.asar|default_app\.asar|app-update\.yml|bundled-plugins)/.test(name),
    )
  ) {
    throw new Error("Unexpected client executable, server payload or update feed.");
  }
  if (values["keep-unpacked"]) {
    NodeFS.cpSync(unpacked, NodePath.join(output, `Raylane-Client-${version}-win-x64`), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  }
}

const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-dist-"));
try {
  const stage = NodePath.join(temp, "app");
  NodeFS.mkdirSync(stage);
  NodeFS.mkdirSync(output, { recursive: true });
  NodeFS.copyFileSync(NodePath.join(root, "LICENSE"), NodePath.join(stage, "LICENSE"));
  const destination = NodePath.join(temp, "out", filename);
  NodeFS.mkdirSync(NodePath.dirname(destination));
  if (kind === "server") await buildHost(stage, destination);
  else if (kind === "desktop") buildInstaller(stage, temp);
  else {
    run(["--run", "build:client"], root);
    stageWeb(stage);
    await buildZip("web", stage, destination);
  }
  if (!values["unpacked-only"]) {
    NodeFS.copyFileSync(destination, artifact, NodeFS.constants.COPYFILE_EXCL);
    NodeProcess.stdout.write(`Created ${artifact}\n`);
  }
} finally {
  NodeFS.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}

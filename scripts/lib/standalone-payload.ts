// @effect-diagnostics nodeBuiltinImport:off -- Build tooling copies physical files from the local dependency tree.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import {
  installedTreeDigest,
  readOfficialCatalog,
  selectRegistryAssetForPlatform,
} from "@raylane/plugin-kernel";
import * as Effect from "effect/Effect";
import { BUNDLED_DEFAULT_OFFICIAL_PLUGINS } from "./packaged-artifact-hygiene.ts";
import { selectCliRuntimeExternalDependencies } from "./cli-external-packages.ts";
import { selectDesktopRuntimeExternalDependencies } from "./desktop-external-packages.ts";

type PackageManifest = {
  readonly name: string;
  readonly version: string;
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
};

const readPackage = (directory: string): PackageManifest =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(directory, "package.json"), "utf8"));

const normalized = (path: string) => path.replaceAll("\\", "/");

export function copyRuntimeTree(from: string, to: string) {
  NodeFS.cpSync(from, to, {
    recursive: true,
    filter: (file) => {
      const relative = normalized(NodePath.relative(from, file));
      if (
        /(^|\/)(node_modules|\.vite|\.bin|\.git|__tests__|test|tests|patches)(\/|$)/.test(
          relative,
        ) ||
        /\.(map|pdb|glb|patch|d\.ts)$/i.test(relative) ||
        /^prebuilds\/(?!win32-x64(?:\/|$))/.test(relative)
      )
        return false;
      if (NodeFS.lstatSync(file).isSymbolicLink()) {
        throw new Error(`Standalone packages cannot link to the checkout: ${file}`);
      }
      return true;
    },
  });
}

// Resolve from each real package directory. Copying pnpm junctions would bind an installation to this checkout.
export function stageWindowsDependencies(
  kind: "server" | "desktop",
  appDirectory: string,
  destination: string,
) {
  const versions = new Map<string, string>();
  const roots =
    kind === "server"
      ? selectCliRuntimeExternalDependencies
      : selectDesktopRuntimeExternalDependencies;
  const visit = (name: string, parent: string, optional = false) => {
    if (optional && /-win32-(?:ia32|arm64)(?:-|$)/.test(name)) return;
    const resolver = NodeModule.createRequire(NodePath.join(parent, "package.json"));
    const paths = resolver.resolve.paths(name) ?? [];
    const location = paths
      .map((base) => NodePath.join(base, name))
      .find((dir) => NodeFS.existsSync(NodePath.join(dir, "package.json")));
    if (!location) {
      if (optional && !name.includes("win32-x64")) return;
      throw new Error(`Missing ${kind} runtime dependency ${name} required by ${parent}`);
    }
    const source = NodeFS.realpathSync(location);
    const pkg = readPackage(source);
    if ((pkg.os && !pkg.os.includes("win32")) || (pkg.cpu && !pkg.cpu.includes("x64"))) {
      if (optional) return;
      throw new Error(`Unsupported Windows x64 dependency: ${name}`);
    }
    if (name.startsWith("@raylane/") || pkg.name !== name || !pkg.version) {
      throw new Error(`Unresolved standalone dependency ${name} at ${source}`);
    }
    const existing = versions.get(name);
    if (existing !== undefined) {
      if (existing !== pkg.version) {
        throw new Error(`Conflicting runtime versions of ${name}: ${existing} and ${pkg.version}`);
      }
      return;
    }
    versions.set(name, pkg.version);
    copyRuntimeTree(source, NodePath.join(destination, "node_modules", name));
    for (const child of Object.keys(pkg.dependencies ?? {})) visit(child, source);
    for (const child of Object.keys(pkg.optionalDependencies ?? {})) visit(child, source, true);
  };
  for (const name of Object.keys(roots(readPackage(appDirectory).dependencies ?? {}))) {
    visit(name, appDirectory);
  }
  // outboundHttp loads undici via createRequire on Node 26, outside the ESM dependency graph.
  if (kind === "server") visit("undici", appDirectory);
  return Object.fromEntries(versions);
}

export type Distribution = "server" | "desktop" | "web";

export function verifyServerPlugins(directory: string, version: string) {
  const catalog = Effect.runSync(
    readOfficialCatalog(directory, {
      allowLocalTestKey: /^\d+\.\d+\.\d+-local\.\d+$/.test(version),
    }),
  );
  for (const id of BUNDLED_DEFAULT_OFFICIAL_PLUGINS) {
    const entry = catalog.plugins.find((plugin) => plugin.id === id && plugin.trust === "official");
    const expected = entry && selectRegistryAssetForPlatform(entry, "win32-x64")?.treeSha256;
    if (!expected || installedTreeDigest(NodePath.join(directory, id)) !== expected)
      throw new Error("Invalid signed plugin tree: " + id);
  }
}

const required: Record<Distribution, readonly string[]> = {
  server: [
    "serve.cmd",
    "raylane.cmd",
    "runtime/node.exe",
    "runtime/LICENSE",
    "server/bin.mjs",
    "server/third-party-licenses.json",
    "server/bundled-plugins/registry.json",
    "server/bundled-plugins/registry-public.pem",
    "server/bundled-plugins/builtin.legacy-importer/dist/importer.cjs",
    ...BUNDLED_DEFAULT_OFFICIAL_PLUGINS.flatMap((id) =>
      ["raylane-plugin.json", "dist/server.cjs"].map(
        (file) => "server/bundled-plugins/" + id + "/" + file,
      ),
    ),
    "node_modules/undici/package.json",
    "node_modules/playwright-core/browsers.json",
    "node_modules/node-pty/prebuilds/win32-x64/conpty.node",
    "node_modules/@ff-labs/fff-bin-win32-x64/fff_c.dll",
    "node_modules/@esbuild/win32-x64/esbuild.exe",
  ],
  desktop: [
    "package.json",
    "apps/desktop/dist-electron-client/boot.cjs",
    "apps/desktop/dist-electron-client/main.cjs",
    "apps/desktop/dist-electron-client/preload.cjs",
    "apps/web/dist-client/index.html",
    "apps/web/dist-client/raylane-client.json",
    "node_modules/@napi-rs/keyring-win32-x64-msvc/keyring.win32-x64-msvc.node",
  ],
  web: ["index.html", "raylane-client.json", "third-party-licenses.json"],
};

export function verifyStandaloneFiles(
  kind: Distribution,
  paths: readonly string[],
  previewBrowser: "bundled" | "on-demand" = "bundled",
) {
  const entries = new Set(paths.map((path) => normalized(path).replace(/^\/+/, "")));
  for (const name of entries) {
    if (
      /(^|\/)(?:\.\.|\.git|\.pnpm|userdata|server\.asar|@raylane|@clerk|@statsig)(?:\/|$)|\.(pdb|glb|map|patch)$/i.test(
        name,
      ) ||
      (kind !== "server" &&
        /(^|\/)(?:server|dist-server|bin\.mjs|node\.exe|chrome-headless-shell-[^/]+\.zip|DesktopBackendRecoveryWorker\.cjs|serverCompileCache\.cjs)(?:\/|$)/i.test(
          name,
        )) ||
      (kind === "server" &&
        /^(?:apps\/|client\/|index\.html$|server\/client\/)|(?:^|\/)electron\.exe$/i.test(name)) ||
      (kind === "web" && /(?:^|\/)node_modules\/|\.(?:node|dll|exe|cjs|cmd|asar)$/i.test(name))
    )
      throw new Error(`Unexpected file in ${kind} payload: ${name}`);
  }
  if (kind === "server") {
    const archive = "server/chrome-headless-shell-win64.zip";
    if (previewBrowser === "bundled" && !entries.has(archive))
      throw new Error(`Missing server runtime file: ${archive}`);
    if (previewBrowser === "on-demand" && entries.has(archive))
      throw new Error(`Unexpected browser archive in slim server: ${archive}`);
  }
  for (const name of required[kind]) {
    if (!entries.has(name)) throw new Error(`Missing ${kind} runtime file: ${name}`);
  }
  if (kind !== "server") {
    const prefix = kind === "web" ? "assets/" : "apps/web/dist-client/assets/";
    if (![...entries].some((name) => name.startsWith(prefix) && name.endsWith(".js"))) {
      throw new Error(`Missing ${kind} JavaScript assets`);
    }
  }
}

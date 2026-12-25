// @effect-diagnostics nodeBuiltinImport:off -- Local Windows packaging and hot-reload helper.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as Asar from "@electron/asar";

const LOCAL_PREVIEW_VERSION_RE = /^(\d+\.\d+\.\d+)-local\.(\d+)$/;
const WINDOWS_COMPONENTS_UNINSTALL_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Raylane.Components";

export type LocalComponentRole = "client" | "server";

export interface InstalledComponentInfo {
  readonly version: string;
  readonly source: "components.json" | "server-runtime.json";
  readonly installLocation?: string;
  readonly componentDir?: string;
}

export interface ResolvedLocalHotTarget {
  readonly version: string;
  readonly source: "flag" | "components.json" | "server-runtime.json";
  readonly componentDir?: string;
}

export interface ResolveInstalledComponentOptions {
  readonly platform?: NodeJS.Platform;
  readonly installLocation?: string | null;
  readonly baseDir?: string;
  readonly readRegistryInstallLocation?: () => string | null;
}

export function isLocalPreviewVersion(version: string): boolean {
  return LOCAL_PREVIEW_VERSION_RE.test(version);
}

export function nextLocalPreviewVersion(version: string): string {
  const match = LOCAL_PREVIEW_VERSION_RE.exec(version);
  if (!match) {
    throw new Error(`Expected a local preview version (X.Y.Z-local.N), received "${version}".`);
  }
  const [, base, ordinal] = match;
  return `${base}-local.${Number(ordinal) + 1}`;
}

export function parseRegQueryValue(output: string, valueName: string): string | null {
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.toLowerCase().startsWith(valueName.toLowerCase())) continue;
    const match = /^[^\s]+\s+REG_(?:EXPAND_)?SZ\s+(.+)$/i.exec(line);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function queryWindowsInstallLocation(): string | null {
  try {
    const output = NodeChildProcess.execFileSync(
      "reg.exe",
      ["query", WINDOWS_COMPONENTS_UNINSTALL_KEY, "/v", "InstallLocation"],
      { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return parseRegQueryValue(output, "InstallLocation");
  } catch {
    return null;
  }
}

function readComponentsManifest(installLocation: string): {
  readonly client?: { readonly version?: unknown; readonly directory?: unknown };
  readonly server?: { readonly version?: unknown; readonly directory?: unknown };
} | null {
  const manifestPath = NodePath.join(installLocation, "components.json");
  if (!NodeFS.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as {
      readonly client?: { readonly version?: unknown; readonly directory?: unknown };
      readonly server?: { readonly version?: unknown; readonly directory?: unknown };
    };
  } catch {
    return null;
  }
}

function readServerRuntimeVersion(baseDir: string): string | null {
  const runtimePath = NodePath.join(baseDir, "userdata", "server-runtime.json");
  if (!NodeFS.existsSync(runtimePath)) return null;
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(runtimePath, "utf8")) as {
      readonly serverVersion?: unknown;
    };
    return typeof parsed.serverVersion === "string" && parsed.serverVersion.length > 0
      ? parsed.serverVersion
      : null;
  } catch {
    return null;
  }
}

export function readInstalledComponentInfo(
  role: LocalComponentRole,
  options: ResolveInstalledComponentOptions = {},
): InstalledComponentInfo | null {
  const platform = options.platform ?? NodeProcess.platform;
  const installLocation =
    options.installLocation !== undefined
      ? options.installLocation
      : platform === "win32"
        ? (options.readRegistryInstallLocation ?? queryWindowsInstallLocation)()
        : null;

  if (installLocation) {
    const manifest = readComponentsManifest(installLocation);
    const entry = manifest?.[role];
    if (typeof entry?.version === "string" && entry.version.length > 0) {
      const directory =
        typeof entry.directory === "string" && entry.directory.length > 0
          ? NodePath.join(installLocation, role === "client" ? "Client" : "Server", entry.directory)
          : undefined;
      return {
        version: entry.version,
        source: "components.json",
        installLocation,
        ...(directory ? { componentDir: directory } : {}),
      };
    }
  }

  if (role === "server" && options.baseDir) {
    const runtimeVersion = readServerRuntimeVersion(options.baseDir);
    if (runtimeVersion) {
      return {
        version: runtimeVersion,
        source: "server-runtime.json",
      };
    }
  }

  return null;
}

export function resolveLocalHotVersion(
  role: LocalComponentRole,
  explicitVersion?: string,
  options: ResolveInstalledComponentOptions = {},
): ResolvedLocalHotTarget {
  const label = role === "client" ? "Raylane Client" : "Raylane Server";
  const installed = readInstalledComponentInfo(role, options);

  if (explicitVersion !== undefined) {
    if (!isLocalPreviewVersion(explicitVersion)) {
      throw new Error(
        `Expected a local preview version (X.Y.Z-local.N), received "${explicitVersion}".`,
      );
    }
    return {
      version: explicitVersion,
      source: "flag",
      ...(installed?.version === explicitVersion && installed.componentDir
        ? { componentDir: installed.componentDir }
        : {}),
    };
  }

  if (!installed) {
    throw new Error(
      `Could not detect an installed ${label} version. Pass --version <X.Y.Z-local.N> explicitly.`,
    );
  }
  if (!isLocalPreviewVersion(installed.version)) {
    throw new Error(
      `Installed ${label} version "${installed.version}" is not a local preview build (-local.N) and does not support local hot-reload. Pass --version <X.Y.Z-local.N> to target another install.`,
    );
  }
  return {
    version: installed.version,
    source: installed.source,
    ...(installed.componentDir ? { componentDir: installed.componentDir } : {}),
  };
}

export function resolveDefaultClientUpdateVersion(
  explicitVersion?: string,
  options: ResolveInstalledComponentOptions = {},
): string {
  if (explicitVersion !== undefined) {
    if (!isLocalPreviewVersion(explicitVersion)) {
      throw new Error("Expected a local preview version.");
    }
    return explicitVersion;
  }
  const installed = readInstalledComponentInfo("client", options);
  if (installed && isLocalPreviewVersion(installed.version)) {
    return nextLocalPreviewVersion(installed.version);
  }
  throw new Error(
    "Could not detect an installed local preview Raylane Client. Pass --build-version <X.Y.Z-local.N>.",
  );
}

export function resolveComponentLocalHotOptions(
  version: string,
  flags: { readonly "no-local-ui"?: boolean; readonly "no-local-hot"?: boolean } = {},
): { readonly localUi: boolean; readonly localHot: boolean } {
  if (!isLocalPreviewVersion(version)) {
    return { localUi: false, localHot: false };
  }
  return {
    localUi: !flags["no-local-ui"],
    localHot: !flags["no-local-hot"],
  };
}

export function clientDirTrustsLocalUiKey(clientDir: string, expectedKey: string): boolean {
  const archive = NodePath.join(clientDir, "resources", "app.asar");
  if (!NodeFS.existsSync(archive)) return false;
  const main = Asar.extractFile(
    archive,
    NodePath.join("apps", "desktop", "dist-electron-client", "main.cjs"),
  ).toString("utf8");
  return main.includes(expectedKey);
}

export function serverDirTrustsLocalHotKey(serverDir: string, expectedKey: string): boolean {
  const distDir = NodePath.join(serverDir, "server");
  if (!NodeFS.existsSync(distDir)) return false;
  return NodeFS.readdirSync(distDir).some(
    (name) =>
      name.endsWith(".mjs") &&
      NodeFS.readFileSync(NodePath.join(distDir, name), "utf8").includes(expectedKey),
  );
}

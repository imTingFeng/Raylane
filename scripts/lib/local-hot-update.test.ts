// @effect-diagnostics nodeBuiltinImport:off -- Temporary filesystem fixtures for local packaging unit tests.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  isLocalPreviewVersion,
  nextLocalPreviewVersion,
  parseRegQueryValue,
  readInstalledComponentInfo,
  resolveComponentLocalHotOptions,
  resolveDefaultClientUpdateVersion,
  resolveLocalHotVersion,
  serverDirTrustsLocalHotKey,
} from "./local-hot-update.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("local-hot-update", () => {
  it("validates and increments local preview versions", () => {
    expect(isLocalPreviewVersion("0.1.0-local.35")).toBe(true);
    expect(isLocalPreviewVersion("1.2.3-local.0")).toBe(true);
    expect(isLocalPreviewVersion("0.1.0")).toBe(false);
    expect(isLocalPreviewVersion("0.1.0-preview.3")).toBe(false);
    expect(isLocalPreviewVersion("0.1.0-plus.20261225.1")).toBe(false);

    expect(nextLocalPreviewVersion("0.1.0-local.35")).toBe("0.1.0-local.36");
    expect(() => nextLocalPreviewVersion("0.1.0-preview.3")).toThrow(/local preview version/i);
  });

  it("parses reg.exe query output including paths with spaces", () => {
    const output = [
      "",
      "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Raylane.Components",
      "    InstallLocation    REG_SZ    C:\\Program Files\\Raylane Local",
      "",
    ].join("\r\n");
    expect(parseRegQueryValue(output, "InstallLocation")).toBe("C:\\Program Files\\Raylane Local");
    expect(parseRegQueryValue(output, "MissingValue")).toBeNull();
  });

  it("auto-detects installed Client and Server versions from components.json", () => {
    const installDir = makeTempDir("raylane-install-");
    NodeFS.writeFileSync(
      NodePath.join(installDir, "components.json"),
      JSON.stringify({
        schema: 1,
        product: "Raylane Components",
        client: { version: "0.1.0-local.35", directory: "0.1.0-local.35-abc123" },
        server: { version: "0.1.0-local.36", directory: "0.1.0-local.36-def456" },
      }),
    );

    const client = resolveLocalHotVersion("client", undefined, { installLocation: installDir });
    expect(client).toEqual({
      version: "0.1.0-local.35",
      source: "components.json",
      componentDir: NodePath.join(installDir, "Client", "0.1.0-local.35-abc123"),
    });

    const server = resolveLocalHotVersion("server", undefined, { installLocation: installDir });
    expect(server).toEqual({
      version: "0.1.0-local.36",
      source: "components.json",
      componentDir: NodePath.join(installDir, "Server", "0.1.0-local.36-def456"),
    });

    expect(resolveDefaultClientUpdateVersion(undefined, { installLocation: installDir })).toBe(
      "0.1.0-local.36",
    );
  });

  it("falls back to server-runtime.json for Server when components.json is absent", () => {
    const baseDir = makeTempDir("raylane-server-home-");
    NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(baseDir, "userdata", "server-runtime.json"),
      JSON.stringify({ serverVersion: "0.1.0-local.38" }),
    );

    expect(readInstalledComponentInfo("server", { installLocation: null, baseDir })).toEqual({
      version: "0.1.0-local.38",
      source: "server-runtime.json",
    });

    expect(resolveLocalHotVersion("server", undefined, { installLocation: null, baseDir })).toEqual(
      {
        version: "0.1.0-local.38",
        source: "server-runtime.json",
      },
    );
  });

  it("rejects non-local installed versions unless an explicit local version is passed", () => {
    const installDir = makeTempDir("raylane-release-install-");
    NodeFS.writeFileSync(
      NodePath.join(installDir, "components.json"),
      JSON.stringify({
        client: { version: "0.1.0-preview.4", directory: "0.1.0-preview.4-abc" },
      }),
    );

    expect(() =>
      resolveLocalHotVersion("client", undefined, { installLocation: installDir }),
    ).toThrow(/not a local preview build/i);

    expect(
      resolveLocalHotVersion("client", "0.1.0-local.40", { installLocation: installDir }),
    ).toEqual({
      version: "0.1.0-local.40",
      source: "flag",
    });
  });

  it("enables local hot-reload flags automatically for -local.N builds and keeps them off for releases", () => {
    expect(resolveComponentLocalHotOptions("0.1.0-local.36")).toEqual({
      localUi: true,
      localHot: true,
    });
    expect(
      resolveComponentLocalHotOptions("0.1.0-local.36", {
        "no-local-ui": true,
        "no-local-hot": false,
      }),
    ).toEqual({
      localUi: false,
      localHot: true,
    });
    expect(resolveComponentLocalHotOptions("0.1.0")).toEqual({
      localUi: false,
      localHot: false,
    });
    expect(resolveComponentLocalHotOptions("0.1.0-preview.3")).toEqual({
      localUi: false,
      localHot: false,
    });
    expect(resolveComponentLocalHotOptions("0.1.0-plus.20261225.1")).toEqual({
      localUi: false,
      localHot: false,
    });
  });

  it("checks whether a staged Server directory embeds the local hot key", () => {
    const serverDir = makeTempDir("raylane-server-stage-");
    NodeFS.mkdirSync(NodePath.join(serverDir, "server"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(serverDir, "server", "bin.mjs"),
      'const key = "EXPECTED_PUBLIC_MODULUS";\n',
    );
    expect(serverDirTrustsLocalHotKey(serverDir, "EXPECTED_PUBLIC_MODULUS")).toBe(true);
    expect(serverDirTrustsLocalHotKey(serverDir, "DIFFERENT_KEY")).toBe(false);
  });
});

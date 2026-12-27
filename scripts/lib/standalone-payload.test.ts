import { describe, expect, it } from "vite-plus/test";
import { BUNDLED_DEFAULT_OFFICIAL_PLUGINS } from "./packaged-artifact-hygiene.ts";
import { verifyServerPlugins, verifyStandaloneFiles } from "./standalone-payload.ts";

describe("standalone distribution boundaries", () => {
  const web = ["index.html", "third-party-licenses.json", "raylane-client.json", "assets/index.js"];

  it("validates local plugin trees and rejects local keys for release builds", () => {
    const root = `${import.meta.dirname}/../../apps/desktop/bundled-plugins`;
    expect(() => verifyServerPlugins(root, "0.1.0-local.35")).not.toThrow();
    expect(() => verifyServerPlugins(root, "0.1.0")).toThrow(/local-test/);
  });

  it("requires deployable Web assets", () => {
    expect(() => verifyStandaloneFiles("web", web)).not.toThrow();
    expect(() => verifyStandaloneFiles("web", web.slice(0, -1))).toThrow("JavaScript assets");
  });

  it.each([
    ["web", "server/bin.mjs"],
    ["web", "assets/node.exe"],
    ["web", "assets/secret.map"],
    ["desktop", "\\apps\\desktop\\dist-electron-client\\backend\\DesktopBackendRecoveryWorker.cjs"],
    ["desktop", "resources/server.asar"],
    ["desktop", "node_modules/@raylane/shared/package.json"],
    ["server", "server/client/index.html"],
    ["server", "electron.exe"],
    ["server", "userdata/statev2.sqlite"],
  ] as const)("rejects %s payload leakage at %s", (kind, file) => {
    expect(() => verifyStandaloneFiles(kind, [file])).toThrow("Unexpected file");
  });

  it("allows only explicit on-demand builds to omit the pinned browser", () => {
    const server = [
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
    ];
    const offline = [...server, "server/chrome-headless-shell-win64.zip"];
    expect(() => verifyStandaloneFiles("server", server)).toThrow(
      "chrome-headless-shell-win64.zip",
    );
    expect(() => verifyStandaloneFiles("server", offline)).not.toThrow();
    expect(() =>
      verifyStandaloneFiles(
        "server",
        offline.filter((name) => !name.includes("importer.cjs")),
      ),
    ).toThrow("importer.cjs");
    expect(() => verifyStandaloneFiles("server", server, "on-demand")).not.toThrow();
    expect(() => verifyStandaloneFiles("server", offline, "on-demand")).toThrow(
      "Unexpected browser",
    );
    expect(() => verifyStandaloneFiles("server", server.slice(1), "on-demand")).toThrow(
      "serve.cmd",
    );
  });
});

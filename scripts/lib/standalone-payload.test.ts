import { describe, expect, it } from "vite-plus/test";
import { verifyStandaloneFiles } from "./standalone-payload.ts";

describe("standalone distribution boundaries", () => {
  const web = ["index.html", "third-party-licenses.json", "raylane-client.json", "assets/index.js"];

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
    expect(() => verifyStandaloneFiles("server", server, "on-demand")).not.toThrow();
    expect(() => verifyStandaloneFiles("server", offline, "on-demand")).toThrow(
      "Unexpected browser",
    );
    expect(() => verifyStandaloneFiles("server", server.slice(1), "on-demand")).toThrow(
      "serve.cmd",
    );
  });
});

import { describe, expect, it } from "vite-plus/test";
import { verifyStandaloneFiles } from "./standalone-payload.ts";

describe("standalone distribution boundaries", () => {
  const web = ["index.html", "third-party-licenses.json", "cobyte-client.json", "assets/index.js"];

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
    ["desktop", "node_modules/@cobyte/shared/package.json"],
    ["server", "server/client/index.html"],
    ["server", "electron.exe"],
    ["server", "userdata/statev2.sqlite"],
  ] as const)("rejects %s payload leakage at %s", (kind, file) => {
    expect(() => verifyStandaloneFiles(kind, [file])).toThrow("Unexpected file");
  });

  it("requires an offline browser in the Windows host archive", () => {
    expect(() =>
      verifyStandaloneFiles("server", [
        "serve.cmd",
        "cobyte.cmd",
        "runtime/node.exe",
        "runtime/LICENSE",
        "server/bin.mjs",
        "server/third-party-licenses.json",
      ]),
    ).toThrow("chrome-headless-shell-win64.zip");
  });
});

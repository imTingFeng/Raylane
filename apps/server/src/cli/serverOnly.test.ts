import { CLI_NODE_ENGINE_RANGE } from "@raylane/shared/cliRelease";
import * as NetService from "@raylane/shared/Net";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { Command } from "effect/cli";
import { vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import { makeCli } from "../binCli.ts";
import { ServerConfig } from "../config.ts";

// The packer replaces this constant before the CLI module graph is evaluated.
vi.hoisted(() => vi.stubGlobal("__RAYLANE_SERVER_ONLY__", true));
const start = vi.fn<(config: ServerConfig["Service"]) => void>();
vi.mock("../server.ts", () => ({
  runServer: Effect.map(ServerConfig, start),
}));

const runtime = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: {
        VITE_DEV_SERVER_URL: "http://127.0.0.1:5173",
        RAYLANE_DEV_AUTH_TOKEN: "a-development-token-that-must-not-be-used",
        RAYLANE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "true",
        RAYLANE_NO_BROWSER: "false",
      },
    }),
  ),
);

it("publishes the same Node requirement used by SSH and WSL launchers", () => {
  expect(packageJson.engines.node).toBe(CLI_NODE_ENGINE_RANGE);
});

it.layer(runtime)("API-only CLI", (it) => {
  it.effect.each(["default", "start", "serve"])("keeps %s independent of Web defaults", (command) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "raylane-api-host-" });
      const args = [home, "--base-dir", home, "--port", "4773"];
      start.mockClear();
      yield* Command.runWith(makeCli(), { version: "0.0.0" })(
        command === "default" ? args : [command, ...args],
      );
      const config = start.mock.lastCall?.[0];
      expect(config).toMatchObject({
        startupPresentation: "headless",
        noBrowser: true,
        autoBootstrapProjectFromCwd: false,
        port: 4773,
        cwd: home,
        host: "127.0.0.1",
        stateDir: path.join(home, "userdata"),
      });
      expect(config?.staticDir).toBeUndefined();
      expect(config?.devUrl).toBeUndefined();
      expect(config?.devAuthToken).toBeUndefined();
    }),
  );

  it.effect("rejects an explicit Web proxy before starting a host", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "raylane-api-host-" });
      const result = yield* Command.runWith(makeCli(), { version: "0.0.0" })([
        "serve",
        "--base-dir",
        home,
        "--dev-url",
        "http://127.0.0.1:5173",
      ]).pipe(Effect.flip);
      expect(String(result)).toContain("--dev-url");
      expect(yield* fs.readDirectory(home)).toEqual([]);
    }),
  );
});

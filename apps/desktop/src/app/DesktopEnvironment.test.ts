import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/Raylane.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/Raylane.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect("loads the standalone client from its own assets without a server sidecar", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment(
        { platform: "win32", dirname: "/repo/apps/desktop/dist-electron-client" },
        {
          RAYLANE_DESKTOP_CLIENT_ONLY: "true",
          VITE_DEV_SERVER_URL: "http://localhost:5173",
          RAYLANE_PORT: "not-a-server-port",
        },
      );
      assert.isTrue(environment.clientOnly);
      assert.isFalse(environment.isDevelopment);
      assert.equal(environment.stateDir, "/Users/alice/.raylane/client");
      assert.equal(environment.clientAssetsDir, "/repo/apps/web/dist-client");
    }),
  );

  it.effect("keeps the installed Windows client separate from the combined app", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment(
        {
          platform: "win32",
          isPackaged: true,
          appPath: "/client/resources/app.asar",
          resourcesPath: "/client/resources",
        },
        { RAYLANE_DESKTOP_CLIENT_ONLY: "true" },
      );
      assert.equal(environment.displayName, "Raylane Client");
      assert.equal(environment.appUserModelId, "dev.raylane.client");
      assert.equal(environment.clientAssetsDir, "/client/resources/app.asar/apps/web/dist-client");
      assert.equal(environment.stateDir, "/Users/alice/.raylane/client");
    }),
  );

  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.appUserModelId, "dev.raylane.desktop");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps the desktop profile independent of inherited legacy overrides", () =>
    Effect.gen(function* () {
      const inherited = {
        COBYTE_HOME: "/legacy",
        COBYTE_DESKTOP_APP_USER_MODEL_ID: "legacy.desktop",
        RAYLANE_DEV_REMOTE_T3_SERVER_ENTRY_PATH: "/legacy/server.mjs",
      };
      const input = { platform: "win32" } as const;
      const defaults = yield* makeEnvironment(input, inherited);
      assert.equal(defaults.stateDir, "/Users/alice/.raylane/userdata");
      assert.equal(defaults.appUserModelId, "dev.raylane.desktop");
      assert.isTrue(Option.isNone(defaults.devRemoteRaylaneServerEntryPath));

      const configured = yield* makeEnvironment(input, {
        ...inherited,
        RAYLANE_HOME: " /custom ",
        RAYLANE_DESKTOP_APP_USER_MODEL_ID: " dev.raylane.custom ",
        RAYLANE_DEV_REMOTE_SERVER_ENTRY_PATH: " /custom/server.mjs ",
      });
      assert.equal(configured.stateDir, "/custom/userdata");
      assert.equal(configured.appUserModelId, "dev.raylane.custom");
      assert.deepStrictEqual(
        configured.devRemoteRaylaneServerEntryPath,
        Option.some("/custom/server.mjs"),
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.raylane/dev");
      assert.equal(production.stateDir, "/Users/alice/.raylane/userdata");
    }),
  );
});

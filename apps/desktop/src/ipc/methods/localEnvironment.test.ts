import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronSafeStorage from "../../electron/ElectronSafeStorage.ts";
import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import * as DesktopShutdown from "../../app/DesktopShutdown.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as ElectronTheme from "../../electron/ElectronTheme.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import {
  getHostEnvironmentId,
  getLocalEnvironmentEnabled,
  getLocalServerMode,
  setKeepAliveOnClientExit,
  setLocalEnvironmentEnabled,
} from "./localEnvironment.ts";

const layerUnusedLifecycleRuntime = Layer.mergeAll(
  DesktopShutdown.layer,
  DesktopState.layer,
  Layer.succeed(
    DesktopEnvironment.DesktopEnvironment,
    DesktopEnvironment.DesktopEnvironment.of(
      {} as DesktopEnvironment.DesktopEnvironment["Service"],
    ),
  ),
  Layer.mock(DesktopWindow.DesktopWindow, {}),
  Layer.mock(ElectronApp.ElectronApp, {}),
  Layer.mock(ElectronTheme.ElectronTheme, {}),
  Layer.mock(ElectronWindow.ElectronWindow, {}),
);

describe("local environment IPC", () => {
  it.effect("keeps the standalone client remote only without changing the saved preference", () =>
    Effect.gen(function* () {
      const settings = yield* DesktopAppSettings.DesktopAppSettings;
      assert.equal(yield* getLocalServerMode.handler(), "client-only");
      assert.isFalse(yield* getLocalEnvironmentEnabled.handler());
      assert.equal(
        (yield* setLocalEnvironmentEnabled.handler(true).pipe(Effect.result))._tag,
        "Failure",
      );
      assert.equal(
        (yield* setKeepAliveOnClientExit.handler(true).pipe(Effect.result))._tag,
        "Failure",
      );
      assert.isTrue((yield* settings.load).localEnvironmentEnabled);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          DesktopAppSettings.layerTest({
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            clientOnly: true,
          }),
          Layer.mock(DesktopLifecycle.DesktopLifecycle, {}),
          Layer.mock(ElectronSafeStorage.ElectronSafeStorage, {}),
          layerUnusedLifecycleRuntime,
        ),
      ),
    ),
  );

  it.effect(
    "restarts once per background mode change and rejects control of independent hosts",
    () => {
      const reasons: string[] = [];
      return Effect.gen(function* () {
        assert.equal(yield* getLocalServerMode.handler(), "foreground");
        yield* setKeepAliveOnClientExit.handler(true);
        yield* setKeepAliveOnClientExit.handler(true);
        assert.equal(yield* getLocalServerMode.handler(), "background");
        yield* setKeepAliveOnClientExit.handler(false);
        const settings = yield* DesktopAppSettings.DesktopAppSettings;
        yield* settings.useIndependentServer("standalone");
        assert.equal(yield* getLocalServerMode.handler(), "standalone");
        assert.isFalse(yield* getLocalEnvironmentEnabled.handler());
        const denied = yield* setKeepAliveOnClientExit.handler(true).pipe(Effect.result);
        assert.equal(denied._tag, "Failure");
        if (denied._tag === "Failure")
          assert.equal(denied.failure._tag, "BackgroundServerUnavailable");
        assert.deepEqual(reasons, ["keepAliveOnClientExit=true", "keepAliveOnClientExit=false"]);
      }).pipe(
        Effect.provideService(
          DesktopEnvironment.DesktopEnvironment,
          DesktopEnvironment.DesktopEnvironment.of({
            platform: "win32",
          } as DesktopEnvironment.DesktopEnvironment["Service"]),
        ),
        Effect.provide(
          Layer.mergeAll(
            DesktopAppSettings.layerTest(),
            Layer.mock(ElectronSafeStorage.ElectronSafeStorage, {
              isEncryptionAvailable: Effect.succeed(true),
            }),
            Layer.mock(DesktopLifecycle.DesktopLifecycle, {
              relaunch: (reason) =>
                Effect.sync(() => {
                  reasons.push(reason);
                }),
            }),
            layerUnusedLifecycleRuntime,
          ),
        ),
      );
    },
  );
  it.effect("reads the shared home identity without creating one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = yield* fs.makeTempDirectoryScoped();
      const environment = DesktopEnvironment.DesktopEnvironment.of({
        path,
        stateDir,
      } as DesktopEnvironment.DesktopEnvironment["Service"]);
      const read = getHostEnvironmentId
        .handler(undefined)
        .pipe(Effect.provideService(DesktopEnvironment.DesktopEnvironment, environment));
      assert.strictEqual(yield* read, null);
      assert.isFalse(yield* fs.exists(path.join(stateDir, "environment-id")));
      yield* fs.writeFileString(path.join(stateDir, "environment-id"), "  service-id\n");
      assert.strictEqual(yield* read, "service-id");
      yield* fs.writeFileString(path.join(stateDir, "environment-id"), "\n");
      assert.strictEqual(yield* read, null);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
  it.effect("relaunches only when the setting changes and keeps other settings", () => {
    const relaunchReasons: Array<string> = [];
    const layer = Layer.mergeAll(
      DesktopAppSettings.layerTest({
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        wslBackendEnabled: true,
      }),
      Layer.mock(DesktopLifecycle.DesktopLifecycle, {
        relaunch: (reason) =>
          Effect.sync(() => {
            relaunchReasons.push(reason);
          }),
      }),
      layerUnusedLifecycleRuntime,
    );
    return Effect.gen(function* () {
      yield* setLocalEnvironmentEnabled.handler(false);
      assert.isFalse(yield* getLocalEnvironmentEnabled.handler());
      yield* setLocalEnvironmentEnabled.handler(false);
      assert.deepEqual(relaunchReasons, ["localEnvironmentEnabled=false"]);

      yield* setLocalEnvironmentEnabled.handler(true);
      assert.isTrue(yield* getLocalEnvironmentEnabled.handler());
      const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
      assert.isTrue((yield* appSettings.get).wslBackendEnabled);
      assert.deepEqual(relaunchReasons, [
        "localEnvironmentEnabled=false",
        "localEnvironmentEnabled=true",
      ]);
    }).pipe(Effect.provide(layer));
  });
});

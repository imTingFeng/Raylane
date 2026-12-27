import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "../../app/DesktopLifecycle.ts";
import { BackgroundServerUnavailable } from "../../backend/DesktopBackgroundServer.ts";
import * as ElectronSafeStorage from "../../electron/ElectronSafeStorage.ts";
import * as DesktopAppSettings from "../../settings/DesktopAppSettings.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod, makeSyncIpcMethod } from "../DesktopIpc.ts";

export const getLocalEnvironmentEnabled = makeSyncIpcMethod({
  channel: IpcChannels.GET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.localEnvironment.getEnabled")(function* () {
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    return (yield* appSettings.get).localEnvironmentEnabled;
  }),
});

export const setLocalEnvironmentEnabled = makeIpcMethod({
  channel: IpcChannels.SET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.localEnvironment.setEnabled")(function* (enabled) {
    const appSettings = yield* DesktopAppSettings.DesktopAppSettings;
    const current = yield* appSettings.get;
    if (current.clientOnly || current.independentServer) {
      return yield* new BackgroundServerUnavailable({
        message: "This client does not manage the local server.",
      });
    }
    const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
    const change = yield* appSettings.setLocalEnvironmentEnabled(enabled);
    if (change.changed) {
      yield* lifecycle.relaunch(`localEnvironmentEnabled=${enabled}`);
    }
  }),
});

const readLocalServerMode = Effect.gen(function* () {
  const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
  if (settings.clientOnly) return "client-only" as const;
  if (settings.independentServer) return settings.independentServer;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (
    environment.platform !== "win32" ||
    !settings.localEnvironmentEnabled ||
    (settings.wslOnly && settings.wslBackendEnabled)
  )
    return null;
  return settings.keepAliveOnClientExit ? ("background" as const) : ("foreground" as const);
});

export const getLocalServerMode = makeSyncIpcMethod({
  channel: IpcChannels.GET_LOCAL_SERVER_MODE_CHANNEL,
  result: Schema.NullOr(
    Schema.Literals(["background", "foreground", "standalone", "service", "client-only"]),
  ),
  handler: () => readLocalServerMode,
});

export const setKeepAliveOnClientExit = makeIpcMethod({
  channel: IpcChannels.SET_KEEP_ALIVE_ON_CLIENT_EXIT_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.localEnvironment.setKeepAliveOnClientExit")(function* (enabled) {
    const mode = yield* readLocalServerMode;
    if (mode !== "foreground" && mode !== "background") {
      return yield* new BackgroundServerUnavailable({
        message: "Background hosting requires the native Windows local environment.",
      });
    }
    const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
    if (enabled && !(yield* safeStorage.isEncryptionAvailable)) {
      return yield* new BackgroundServerUnavailable({
        message: "Secure storage is unavailable for background hosting.",
      });
    }
    const settings = yield* DesktopAppSettings.DesktopAppSettings;
    const change = yield* settings.setKeepAliveOnClientExit(enabled);
    if (change.changed) {
      yield* (yield* DesktopLifecycle.DesktopLifecycle).relaunch(
        `keepAliveOnClientExit=${enabled}`,
      );
    }
  }),
});

// A background service sharing this app's home records its environment ID in the same state dir.
export const getHostEnvironmentId = makeIpcMethod({
  channel: IpcChannels.GET_HOST_ENVIRONMENT_ID_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.localEnvironment.getHostEnvironmentId")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (environment.clientOnly) return null;
    const fileSystem = yield* FileSystem.FileSystem;
    const contents = yield* fileSystem
      .readFileString(environment.path.join(environment.stateDir, "environment-id"))
      .pipe(Effect.orElseSucceed(() => ""));
    return contents.trim() || null;
  }),
});

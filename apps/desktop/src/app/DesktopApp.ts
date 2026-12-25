import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as NetService from "@raylane/shared/Net";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import { installDesktopIpcHandlers } from "../ipc/DesktopIpcHandlers.ts";
import * as DesktopAppActivation from "./DesktopAppActivation.ts";
import * as DesktopAppIdentity from "./DesktopAppIdentity.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopCliCommand from "./DesktopCliCommand.ts";
import * as DesktopApplicationMenu from "../window/DesktopApplicationMenu.ts";
import { installRemoteControlTray } from "../window/RemoteControlTray.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as PreviewPasskeys from "../preview/Passkeys.ts";
import * as DesktopBackendManager from "../backend/DesktopBackendManager.ts";
import * as DesktopBackendConfiguration from "../backend/DesktopBackendConfiguration.ts";
import { isProcessAlive } from "../backend/DesktopBackgroundProcess.ts";
import * as DesktopBackgroundServer from "../backend/DesktopBackgroundServer.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopHomeOwner from "../backend/DesktopHomeOwner.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import * as DesktopLinuxUrlHandler from "./DesktopLinuxUrlHandler.ts";
import * as DesktopObservability from "./DesktopObservability.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";
import * as DesktopShutdown from "./DesktopShutdown.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopStartupRecovery from "./DesktopStartupRecovery.ts";
import * as DesktopState from "./DesktopState.ts";
import * as DesktopRemoteUpdates from "../updates/DesktopRemoteUpdates.ts";
import * as DesktopShellControlBridge from "./DesktopShellControlBridge.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopUpdateCenter from "../updates/DesktopUpdateCenter.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import * as DesktopWslBackend from "../wsl/DesktopWslBackend.ts";
import * as DesktopRelayConnector from "../relay/DesktopRelayConnector.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import * as HostProcess from "@raylane/shared/HostProcess";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";

const DEFAULT_DESKTOP_BACKEND_PORT = 3773;
const MAX_TCP_PORT = 65_535;
const DESKTOP_BACKEND_PORT_PROBE_HOSTS = ["127.0.0.1", "0.0.0.0", "::"] as const;

const LinuxDesktopSessionConfig = Config.all({
  current: Config.String("XDG_CURRENT_DESKTOP").pipe(Config.option),
  session: Config.String("XDG_SESSION_DESKTOP").pipe(Config.option),
});

const makeDesktopRunId = SecureRandom.SecureRandom.pipe(
  Effect.flatMap((random) => random.uuidV4()),
  Effect.map((value) => value.replaceAll("-", "").slice(0, 12)),
);

export class DesktopBackendPortUnavailableError extends Schema.TaggedError<DesktopBackendPortUnavailableError>()(
  "DesktopBackendPortUnavailableError",
  {
    startPort: Schema.Int,
    maxPort: Schema.Int,
    hosts: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `No desktop backend port is available on hosts ${this.hosts.join(", ")} between ${this.startPort} and ${this.maxPort}.`;
  }
}

export class DesktopDevelopmentBackendPortRequiredError extends Schema.TaggedError<DesktopDevelopmentBackendPortRequiredError>()(
  "DesktopDevelopmentBackendPortRequiredError",
  {},
) {
  override get message(): string {
    return "RAYLANE_PORT is required in desktop development.";
  }
}

const { logInfo: logBootstrapInfo, logWarning: logBootstrapWarning } =
  DesktopObservability.makeComponentLogger("desktop-bootstrap");

const { logInfo: logStartupInfo, logError: logStartupError } =
  DesktopObservability.makeComponentLogger("desktop-startup");

const resolveDesktopBackendPort = Effect.fn("resolveDesktopBackendPort")(function* (
  configuredPort: Option.Option<number>,
) {
  if (Option.isSome(configuredPort)) {
    return {
      port: configuredPort.value,
      selectedByScan: false,
    } as const;
  }

  const net = yield* NetService.NetService;
  for (let port = DEFAULT_DESKTOP_BACKEND_PORT; port <= MAX_TCP_PORT; port += 1) {
    let availableOnEveryHost = true;

    for (const host of DESKTOP_BACKEND_PORT_PROBE_HOSTS) {
      if (!(yield* net.canListenOnHost(port, host))) {
        availableOnEveryHost = false;
        break;
      }
    }

    if (availableOnEveryHost) {
      return {
        port,
        selectedByScan: true,
      } as const;
    }
  }

  return yield* new DesktopBackendPortUnavailableError({
    startPort: DEFAULT_DESKTOP_BACKEND_PORT,
    maxPort: MAX_TCP_PORT,
    hosts: DESKTOP_BACKEND_PORT_PROBE_HOSTS,
  });
});

const handleFatalStartupError = Effect.fn("desktop.startup.handleFatalStartupError")(function* (
  stage: string,
  error: unknown,
): Effect.fn.Return<
  void,
  never,
  | DesktopShutdown.DesktopShutdown
  | DesktopState.DesktopState
  | ElectronApp.ElectronApp
  | ElectronDialog.ElectronDialog
> {
  const shutdown = yield* DesktopShutdown.DesktopShutdown;
  const state = yield* DesktopState.DesktopState;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const message = error instanceof Error ? error.message : String(error);
  const detail =
    error instanceof Error && typeof error.stack === "string" ? `\n${error.stack}` : "";
  yield* logStartupError("fatal startup error", {
    stage,
    message,
    ...(detail.length > 0 ? { detail } : {}),
  });
  const wasQuitting = yield* Ref.getAndSet(state.quitting, true);
  if (!wasQuitting) {
    yield* electronDialog.showErrorBox(
      m(msg("Raylane failed to start")),
      `Stage: ${stage}\n${message}${detail}`,
    );
  }
  yield* shutdown.request;
  yield* electronApp.quit;
});

const fatalStartupCause = <E>(stage: string, cause: Cause.Cause<E>) =>
  handleFatalStartupError(stage, Cause.pretty(cause)).pipe(Effect.andThen(Effect.failCause(cause)));

const stopAllPoolInstances = Effect.fn("desktop.app.stopAllPoolInstances")(function* () {
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
  const markerPath = yield* (yield* DesktopShutdown.DesktopShutdown).getReadyMarkerPath;
  const instances = yield* pool.list;
  const primary = instances.find(
    (instance) => instance.id === DesktopBackendManager.PRIMARY_INSTANCE_ID,
  );
  const running = primary
    ? Option.getOrUndefined(yield* primary.currentConfig)?.bootstrap
    : undefined;
  const updatePid =
    markerPath !== null && primary && running?.desktopBackground
      ? Option.getOrUndefined((yield* primary.snapshot).activePid)
      : undefined;
  let keepBackground = false;
  if (
    markerPath === null &&
    running?.desktopBackground &&
    settings.localEnvironmentEnabled &&
    settings.keepAliveOnClientExit &&
    !(settings.wslOnly && settings.wslBackendEnabled)
  ) {
    // Reattaching after an exposure change would keep serving the old configuration.
    const next = yield* (yield* DesktopServerExposure.DesktopServerExposure).backendConfig;
    keepBackground =
      running.host === next.bindHost &&
      running.port === next.port &&
      running.tailscaleServeEnabled === next.tailscaleServeEnabled &&
      running.tailscaleServePort === next.tailscaleServePort;
  }
  yield* Effect.forEach(
    instances,
    (instance) =>
      instance.stop({
        timeout: DesktopBackendManager.BACKEND_QUIT_STOP_TIMEOUT,
        ...(keepBackground && instance === primary ? { preserveBackground: true } : {}),
      }),
    { concurrency: "unbounded" },
  );
  if (updatePid !== undefined && isProcessAlive(updatePid)) {
    yield* logBootstrapWarning(
      "withholding update readiness while the background server is running",
      { pid: updatePid },
    );
    return null;
  }
  return markerPath;
});

// Spawns the local backend as soon as the protocol, IPC, and legacy storage that every window needs exist.
/**
 * The server reads RAYLANE_FEATURE_FLAGS once at start, from the value cached at the last
 * discovery. When the login shell now sets different flags, restart it so they apply.
 */
const restartOnFeatureFlagChange = Effect.fn("desktop.restartOnFeatureFlagChange")(function* (
  backend: DesktopBackendManager.DesktopBackendInstance,
) {
  const state = yield* DesktopState.DesktopState;
  const shellEnvironment = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  let startedWith = (yield* HostProcess.Environment).RAYLANE_FEATURE_FLAGS;
  yield* shellEnvironment.updates.pipe(
    Stream.filter((snapshot) => snapshot.discovered),
    Stream.runForEach(
      Effect.fnUntraced(function* (snapshot) {
        const flags = snapshot.environment.RAYLANE_FEATURE_FLAGS ?? undefined;
        if (flags === startedWith || (yield* Ref.get(state.quitting))) return;
        startedWith = flags;
        yield* logBootstrapInfo("restarting backend for changed RAYLANE_FEATURE_FLAGS");
        yield* backend.stop();
        yield* backend.start;
      }),
    ),
  );
});

const startLocalBackend = Effect.gen(function* () {
  const state = yield* DesktopState.DesktopState;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* logBootstrapInfo("bootstrap start");

  const settings = yield* desktopSettings.get;
  const electronProtocol = yield* ElectronProtocol.ElectronProtocol;
  yield* electronProtocol.registerDesktopProtocol({
    scheme: ElectronProtocol.getDesktopScheme(environment.isDevelopment),
    ...(environment.isDevelopment
      ? { targetOrigin: Option.getOrThrow(environment.devServerUrl) }
      : {
          assetDirectory: environment.clientAssetsDir,
          ...(environment.clientOnly && environment.isPackaged
            ? {
                localUi: { stateDir: environment.stateDir, version: environment.appVersion },
              }
            : {}),
        }),
    identityFrontendApiHostname: undefined,
  });
  yield* installDesktopIpcHandlers({ clientOnly: environment.clientOnly });
  yield* logBootstrapInfo("bootstrap ipc handlers registered");
  if (!environment.clientOnly) {
    // The combined build imports its old profile before the first window reads storage.
    yield* (yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage).load(
      yield* (yield* DesktopAppIdentity.DesktopAppIdentity).resolveUserDataPath,
    );
  }

  if (!settings.localEnvironmentEnabled) {
    yield* logBootstrapInfo("bootstrap skipping local environment (disabled in settings)");
    return false;
  }

  const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;

  if (environment.isDevelopment && Option.isNone(environment.configuredBackendPort)) {
    return yield* new DesktopDevelopmentBackendPortRequiredError();
  }

  const nativePrimary = !(settings.wslOnly && settings.wslBackendEnabled);
  const background =
    nativePrimary && environment.platform === "win32" && settings.keepAliveOnClientExit;
  const discover = Effect.gen(function* () {
    const live = yield* DesktopHomeOwner.discoverLocalServer();
    if (!live) return null;
    const mode = live.record.runtimeMode;
    if (mode === "service" || mode === "standalone") return { kind: "independent", mode } as const;
    if (background && mode === "desktop-managed" && live.record.desktopBackground === true) {
      return { kind: "background", live } as const;
    }
    return null;
  });

  const initial = nativePrimary ? yield* discover : null;
  if (!initial) yield* DesktopBackendPool.recoverLocalBackend;
  const occupied =
    nativePrimary && !initial && !(yield* DesktopHomeOwner.awaitHomeOwnershipRelease());
  // A starting host can publish its runtime record while we wait for a previous owner to exit.
  const current = occupied ? yield* discover : initial;
  if (current?.kind === "independent") {
    // Keep the saved preference. Existing paired connections use the normal authenticated catalog.
    yield* desktopSettings.useIndependentServer(current.mode);
    yield* logBootstrapInfo("using a separately managed local server", { mode: current.mode });
    return false;
  }
  if (occupied && !current) {
    const owner = yield* DesktopHomeOwner.readLiveHomeOwner();
    yield* logBootstrapWarning("bootstrap found another server owning the Raylane home", {
      owner: Option.getOrNull(owner),
    });
    yield* (yield* ElectronDialog.ElectronDialog).showErrorBox(
      m(msg("This Raylane home is unavailable")),
      DesktopHomeOwner.homeOwnedMessage(owner),
    );
    yield* (yield* ElectronApp.ElectronApp).quit;
    return false;
  }

  const resume = current?.live;
  if (background) {
    const session = resume
      ? yield* DesktopBackgroundServer.resumeSession(resume.origin, resume.record.pid)
      : yield* DesktopBackgroundServer.createSession();
    yield* (yield* DesktopBackendConfiguration.DesktopBackendConfiguration).configureBackground(
      session,
    );
  }
  const backendPortSelection = resume
    ? { port: resume.record.port, selectedByScan: false }
    : yield* resolveDesktopBackendPort(environment.configuredBackendPort);
  const backendPort = backendPortSelection.port;
  yield* logBootstrapInfo(
    backendPortSelection.selectedByScan
      ? "selected backend port via sequential scan"
      : "using configured backend port",
    {
      port: backendPort,
      ...(backendPortSelection.selectedByScan ? { startPort: DEFAULT_DESKTOP_BACKEND_PORT } : {}),
    },
  );

  if (settings.serverExposureMode !== environment.defaultDesktopSettings.serverExposureMode) {
    yield* logBootstrapInfo("bootstrap restoring persisted server exposure mode", {
      mode: settings.serverExposureMode,
    });
  }
  const serverExposureState = yield* serverExposure.configureFromSettings({ port: backendPort });
  const backendConfig = yield* serverExposure.backendConfig;
  yield* logBootstrapInfo("bootstrap resolved backend endpoint", {
    baseUrl: backendConfig.httpBaseUrl.href,
  });
  if (serverExposureState.endpointUrl) {
    yield* logBootstrapInfo("bootstrap enabled network access", {
      endpointUrl: serverExposureState.endpointUrl,
    });
  } else if (
    settings.serverExposureMode === "network-accessible" &&
    serverExposureState.mode === "local-only"
  ) {
    yield* logBootstrapWarning(
      "bootstrap fell back to local-only because no advertised network host was available",
    );
  }

  if (yield* Ref.get(state.quitting)) {
    return false;
  }
  if (settings.wslOnly === true && settings.wslBackendEnabled === true) {
    yield* desktopWindow.showConnectingSplash;
  }
  const primaryBackend = yield* (yield* DesktopBackendPool.DesktopBackendPool).primary;
  yield* primaryBackend.start;
  yield* logBootstrapInfo("bootstrap backend start requested");
  if (!resume) yield* Effect.forkScoped(restartOnFeatureFlagChange(primaryBackend));
  // The renderer asks for this token first; minting it at readiness saves a round trip.
  yield* Effect.forkScoped(
    (yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth).getBearerToken.pipe(
      Effect.ignore,
    ),
  );
  return true;
}).pipe(Effect.withSpan("desktop.startLocalBackend"));

const bootstrap = Effect.fn("desktop.bootstrap")(function* (backendStarted: boolean) {
  const state = yield* DesktopState.DesktopState;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const appActivation = yield* DesktopAppActivation.DesktopAppActivation;
  const settings = yield* desktopSettings.get;
  const startAppActivation = appActivation.start.pipe(
    Effect.tap(() => logBootstrapInfo("desktop app control socket ready")),
    Effect.catch((error) => logStartupError("desktop app control socket unavailable", { error })),
  );
  if (settings.localEnvironmentEnabled && (!backendStarted || (yield* Ref.get(state.quitting)))) {
    return;
  }

  yield* snapShot.initialize;
  if (!settings.clientOnly) {
    // Only the user's own login shell PATH shows every raylane a new terminal runs; a fresh install has
    // no cached one. Without it, the command is left to Settings.
    const installCli = (yield* DesktopCliCommand.DesktopCliCommand).installOnFirstLaunch;
    yield* Effect.forkScoped(
      (yield* DesktopShellEnvironment.DesktopShellEnvironment).awaitUserShellDiscovery.pipe(
        Effect.flatMap((found) =>
          found || environment.platform === "win32"
            ? installCli
            : logBootstrapInfo("skipped installing the raylane command without the shell PATH"),
        ),
      ),
    );
  }

  if (!settings.localEnvironmentEnabled) {
    // The backend config refreshes the launcher when the local environment runs; an update may move the app.
    if (!settings.clientOnly) yield* DesktopCliShim.install;
    if (!(yield* Ref.get(state.quitting))) {
      yield* desktopWindow.createMainIfBackendReady;
    }
    // `raylane <dir>` still reaches the renderer, which opens it on this machine's connected service.
    yield* startAppActivation;
    return;
  }

  const primaryBackend = yield* (yield* DesktopBackendPool.DesktopBackendPool).primary;
  const config = yield* primaryBackend.currentConfig;
  if (
    !environment.isDevelopment &&
    Option.isSome(config) &&
    Option.isNone(config.value.preflightFailure)
  ) {
    yield* desktopWindow.ensureMain;
  }
  yield* startAppActivation;
  yield* Effect.forkScoped((yield* DesktopWslBackend.DesktopWslBackend).reconcile);
});

const startup = Effect.fn("desktop.startup")(function* (
  trayShutdownRef: Ref.Ref<Effect.Effect<void>>,
) {
  const appIdentity = yield* DesktopAppIdentity.DesktopAppIdentity;
  const applicationMenu = yield* DesktopApplicationMenu.DesktopApplicationMenu;
  const electronApp = yield* ElectronApp.ElectronApp;
  const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
  const linuxUrlHandler = yield* DesktopLinuxUrlHandler.DesktopLinuxUrlHandler;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const preReadyElectronOptions = yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const previewPasskeys = yield* PreviewPasskeys.PreviewPasskeys;

  // A paired host supplies its own tools. The client must not execute the user's login profile.
  if (!environment.clientOnly) {
    yield* (yield* DesktopShellEnvironment.DesktopShellEnvironment).installIntoProcess;
  }
  const hasCommandLinePasswordStore =
    preReadyElectronOptions.linuxPasswordStoreCommandLine !== null;
  const linuxElectronOptions =
    environment.platform === "linux" && !hasCommandLinePasswordStore
      ? DesktopPreReadyPlatform.resolveEarlyLinuxElectronOptionsFromProcess(
          yield* HostProcess.HomeDirectory,
        )
      : preReadyElectronOptions.linux;
  if (linuxElectronOptions !== null && !hasCommandLinePasswordStore) {
    if (
      linuxElectronOptions.passwordStore !== null ||
      preReadyElectronOptions.linux?.passwordStore !== null
    ) {
      yield* electronApp.removeCommandLineSwitch("password-store");
    }
    if (linuxElectronOptions.passwordStore !== null) {
      yield* electronApp.appendCommandLineSwitch(
        "password-store",
        linuxElectronOptions.passwordStore,
      );
    }
  }
  const userDataPath = yield* appIdentity.resolveUserDataPath;
  yield* electronApp.setPath("userData", userDataPath);
  if (
    environment.clientOnly &&
    environment.isPackaged &&
    !(yield* electronApp.requestSingleInstanceLock)
  ) {
    yield* electronApp.exit(0);
    return;
  }
  yield* logStartupInfo("runtime logging configured", { logDir: environment.logDir });
  yield* desktopSettings.load;

  if (linuxElectronOptions !== null) {
    const xdgDesktop = yield* LinuxDesktopSessionConfig;
    yield* logStartupInfo("linux password store configured", {
      passwordStore: hasCommandLinePasswordStore
        ? "command-line"
        : (linuxElectronOptions.passwordStore ?? "electron-default"),
      xdgCurrentDesktop: Option.getOrNull(xdgDesktop.current),
      xdgSessionDesktop: Option.getOrNull(xdgDesktop.session),
    });
  }

  yield* appIdentity.configure;
  yield* lifecycle.register;

  yield* electronApp.whenReady.pipe(
    Effect.withSpan("desktop.electron.whenReady"),
    Effect.catchCause((cause) => fatalStartupCause("whenReady", cause)),
  );
  yield* logStartupInfo("app ready");
  if (environment.platform === "linux") {
    const selectedBackend = yield* safeStorage.selectedStorageBackend;
    yield* logStartupInfo("safe storage ready", {
      backend: Option.getOrElse(selectedBackend, () => "unknown"),
    });
  }
  yield* appIdentity.configure;
  // Sets canInstallUpdates, which the backend bootstrap payload reads.
  yield* updates.configure;
  if (!environment.clientOnly) {
    yield* (yield* DesktopUpdateCenter.DesktopUpdateCenter).start;
    yield* DesktopShellControlBridge.listen;
    yield* DesktopRemoteUpdates.listen;
    yield* DesktopStartupRecovery.listen;
  }
  const backendStarted = yield* startLocalBackend.pipe(
    Effect.catchCause((cause) => fatalStartupCause("bootstrap", cause)),
  );
  yield* previewPasskeys.configure;
  yield* applicationMenu.configure;
  if (backendStarted && environment.platform === "win32") {
    const destroyTray = yield* installRemoteControlTray.pipe(
      Effect.catchCause(() =>
        logBootstrapWarning("remote control tray unavailable").pipe(Effect.as(Effect.void)),
      ),
    );
    yield* Ref.set(trayShutdownRef, destroyTray);
  }
  // Portal identity is prepared pre-ready; MIME helpers must not gate the backend or window.
  yield* linuxUrlHandler.register.pipe(Effect.forkScoped);
  yield* (yield* DesktopRelayConnector.DesktopRelayConnector).start.pipe(Effect.forkScoped);
  yield* bootstrap(backendStarted).pipe(
    Effect.catchCause((cause) => fatalStartupCause("bootstrap", cause)),
  );
});

const scopedProgram = Effect.scoped(
  Effect.gen(function* () {
    const runId = yield* makeDesktopRunId;
    yield* Effect.annotateLogsScoped({ scope: "desktop", runId });
    yield* Effect.annotateCurrentSpan({ scope: "desktop", runId });

    const shutdown = yield* DesktopShutdown.DesktopShutdown;
    const fileSystem = yield* FileSystem.FileSystem;
    const rendererHistory = yield* DesktopRendererHistory.DesktopRendererHistory;
    const relayConnector = yield* DesktopRelayConnector.DesktopRelayConnector;
    const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
    const trayShutdownRef = yield* Ref.make<Effect.Effect<void>>(Effect.void);

    yield* Effect.addFinalizer(() =>
      // Dispose backends, SnapShot worker pools, and tray before writing shutdown-ready so
      // helper Raylane.exe workers exit before an updater observes the marker.
      stopAllPoolInstances().pipe(
        Effect.ensuring(snapShot.shutdown),
        Effect.ensuring(Ref.get(trayShutdownRef).pipe(Effect.flatten)),
        Effect.ensuring(relayConnector.shutdown),
        Effect.ensuring(rendererHistory.shutdown),
        Effect.flatMap((markerPath) =>
          markerPath === null
            ? Effect.void
            : fileSystem.writeFileString(markerPath, `${process.pid}\n`).pipe(Effect.ignore),
        ),
        Effect.ensuring(shutdown.markComplete),
        Effect.withSpan("desktop.app.shutdown"),
      ),
    );

    yield* startup(trayShutdownRef);
    yield* shutdown.awaitRequest;
  }),
);

export const program = scopedProgram.pipe(
  Effect.provide(DesktopRelayConnector.layer),
  Effect.withSpan("desktop.app"),
);

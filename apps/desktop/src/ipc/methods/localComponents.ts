// @effect-diagnostics nodeBuiltinImport:off -- Check the actual executable path and run only the two installed Windows helpers.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as HostProcess from "@cobyte/shared/HostProcess";
import type { LocalComponentAction, LocalComponentStatus } from "@cobyte/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeIpcMethod, makeSyncIpcMethod } from "../DesktopIpc.ts";
import * as IpcChannels from "../channels.ts";

const preferences = [
  "both",
  "client",
  "ask",
  "stop-on-quit",
  "keep",
  "client-login-on",
  "client-login-off",
  "server-login-on",
  "server-login-off",
] as const;
const verbs = ["start", "stop", "restart", "cancel", "pair", "status"] as const;
const Action = Schema.Literals([...preferences, ...verbs]);
const Options = Schema.Struct({
  installed: Schema.Boolean,
  launch: Schema.Literals(["both", "client", "ask"]),
  stopOnQuit: Schema.Boolean,
  signInClient: Schema.Boolean,
  signInServer: Schema.Boolean,
});
const Observation = Schema.Struct({
  state: Schema.Literals([
    "missing",
    "stopped",
    "starting",
    "ready",
    "busy",
    "waiting",
    "stopping",
    "failed",
    "external",
    "unknown",
  ]),
  origin: Schema.optionalKey(Schema.String),
  environmentId: Schema.optionalKey(Schema.String),
  serverVersion: Schema.optionalKey(Schema.String),
  running: Schema.optionalKey(Schema.Int),
  approvals: Schema.optionalKey(Schema.Int),
  queued: Schema.optionalKey(Schema.Int),
});
const Response = Schema.Struct({
  ...Options.fields,
  ...Observation.fields,
  pairUrl: Schema.optionalKey(Schema.String),
});
const Directory = Schema.Struct({
  directory: Schema.String,
  protocol: Schema.Literal(2),
  control: Schema.Literal(1),
});
const Record = Schema.fromJsonString(
  Schema.Struct({
    schema: Schema.Literal(1),
    product: Schema.Literal("CoByte Components Preview"),
    client: Directory,
    server: Schema.NullOr(Directory),
  }),
);
const Pair = Schema.fromJsonString(Schema.Struct({ pairUrl: Schema.NullOr(Schema.String) }));
const decodeRecord = Schema.decodeSync(Record);
const decodeOptions = Schema.decodeEffect(Schema.fromJsonString(Options));
const decodePair = Schema.decodeEffect(Pair);
const decodeObservation = Schema.decodeUnknownSync(Observation);
const decodeResponse = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

class ComponentUnavailable extends Schema.TaggedError<ComponentUnavailable>()(
  "ComponentUnavailable",
  {
    message: Schema.String,
  },
) {}
const unavailable = () =>
  new ComponentUnavailable({
    message:
      "Local Server controls are unavailable. Check the Preview installation or use a remote connection.",
  });

function validatePath(path: string) {
  if (NodeFS.realpathSync.native(path).toLowerCase() !== path.toLowerCase()) throw unavailable();
  return path;
}

export function findInstallation(executable: string) {
  const version = NodePath.dirname(executable);
  const root = NodePath.resolve(version, "../..");
  const name = NodePath.join(root, "components.json");
  if (NodePath.basename(NodePath.dirname(version)) !== "Client" || !NodeFS.existsSync(name))
    return null;
  validatePath(name);
  if (
    NodeFS.statSync(name).size > 65536 ||
    NodeFS.existsSync(NodePath.join(root, ".components-transaction.json"))
  )
    throw unavailable();
  // oxlint-disable-next-line cobyte/no-rpc-permission-bypass -- This is a local package manifest, not an RPC client.
  const { client: installedClient, server: installedServer } = decodeRecord(
    NodeFS.readFileSync(name, "utf8"),
  );
  const safe = /^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?-[a-f0-9]{16}$/u;
  if (
    !safe.test(installedClient.directory) ||
    (installedServer && !safe.test(installedServer.directory)) ||
    validatePath(executable) !==
      NodePath.join(root, "Client", installedClient.directory, "Raylane Client.exe")
  )
    throw unavailable();
  return {
    launcher: validatePath(NodePath.join(root, "CoByte.exe")),
    server: installedServer
      ? NodePath.join(root, "Server", installedServer.directory, "CoByteServer.exe")
      : null,
  };
}

export function isComponentPage(frame: unknown) {
  if (!frame || typeof frame !== "object" || !("url" in frame) || typeof frame.url !== "string")
    return false;
  const url = URL.parse(frame.url);
  return url?.protocol === "cobyte:" && url.host === "app" && !url.username && !url.password;
}

const installation = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (!environment.clientOnly || !environment.isPackaged || environment.platform !== "win32")
    return null;
  const executable = yield* HostProcess.ExecutablePath;
  return yield* Effect.try({ try: () => findInstallation(executable), catch: unavailable });
});

const invoke = (
  file: string,
  kind: "--control" | "--preferences",
  action: LocalComponentAction | "on-quit" | "settings",
) =>
  Effect.callback<string, ComponentUnavailable>((resume) => {
    try {
      NodeChildProcess.execFile(
        validatePath(file),
        [kind, action],
        {
          windowsHide: true,
          maxBuffer: 64 * 1024,
          encoding: "utf8",
          timeout: action === "status" ? 16000 : 190000,
        },
        (error, out) => resume(error ? Effect.fail(unavailable()) : Effect.succeed(out)),
      );
    } catch {
      resume(Effect.fail(unavailable()));
    }
  });

export const hasComponents = makeSyncIpcMethod({
  channel: IpcChannels.HAS_LOCAL_COMPONENTS,
  result: Schema.Boolean,
  handler: () =>
    installation.pipe(
      Effect.map(Boolean),
      Effect.orElseSucceed(() => false),
    ),
});

const state = (raw: string) => {
  const observation = decodeResponse(raw);
  return decodeObservation(
    Object.fromEntries(Object.entries(observation).filter(([, v]) => v !== null)),
  );
};

export const manageLocalComponent = makeIpcMethod({
  channel: IpcChannels.MANAGE_LOCAL_COMPONENT,
  payload: Action,
  result: Response,
  handler: Effect.fn("desktop.ipc.localComponent")(function* (action, event) {
    if (!isComponentPage(event?.senderFrame)) return yield* unavailable();
    const app = yield* installation;
    if (!app) return yield* unavailable();
    const preference = preferences.some((p) => p === action);
    const raw = yield* invoke(app.launcher, "--preferences", preference ? action : "settings");
    const options = yield* decodeOptions(raw).pipe(Effect.mapError(unavailable));
    if (!app.server || !options.installed) return { ...options, state: "missing" as const };
    const server = app.server;
    const status = yield* invoke(
      server,
      "--control",
      preference || action === "pair" ? "status" : action,
    ).pipe(
      Effect.flatMap((response) => Effect.try({ try: () => state(response), catch: unavailable })),
      Effect.orElseSucceed(() => ({ state: "unknown" as const }) as typeof Observation.Type),
    );
    const result: LocalComponentStatus = { ...options, ...status };
    if (action !== "pair") return result;
    if (
      !status.origin ||
      !status.environmentId ||
      !/^http:\/\/127\.0\.0\.1:\d+$/u.test(status.origin)
    )
      return yield* unavailable();
    const reply = yield* invoke(server, "--control", "pair");
    const { pairUrl } = yield* decodePair(reply).pipe(Effect.mapError(unavailable));
    if (!pairUrl) return result;
    const uri = URL.parse(pairUrl);
    if (
      uri?.origin !== status.origin ||
      uri.pathname !== "/" ||
      uri.username ||
      uri.password ||
      uri.search ||
      !uri.hash.startsWith("#token=")
    )
      return yield* unavailable();
    return { ...result, pairUrl };
  }),
});

export const notifyComponentQuit = Effect.gen(function* () {
  const app = yield* installation;
  if (!app?.server) return;
  const raw = yield* invoke(app.launcher, "--preferences", "settings");
  const options = yield* decodeOptions(raw);
  if (options.stopOnQuit) yield* invoke(app.server, "--control", "on-quit");
}).pipe(
  Effect.catchCause(() =>
    Effect.logWarning("Could not confirm local Server exit. Check the Server tray."),
  ),
);

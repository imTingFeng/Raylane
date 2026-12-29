// @effect-diagnostics nodeBuiltinImport:off - Probes the server's native SQLite ownership lock.
import * as NodeSqlite from "node:sqlite";
import { ServerRuntimeRecord } from "@raylane/contracts";
import { probeLocalServer } from "@raylane/shared/localServerDiscovery";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { m } from "../i18n/messages.ts";
import { isProcessAlive } from "./DesktopBackgroundProcess.ts";
import { BACKEND_QUIT_STOP_TIMEOUT } from "./DesktopBackendManager.ts";

// The fields of the server's `server-runtime.json` that identify the owner of a Raylane home.
const HomeOwnerRuntimeState = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  serviceManaged: Schema.optional(Schema.Boolean),
  serverVersion: Schema.optional(Schema.String),
});
export type HomeOwner = typeof HomeOwnerRuntimeState.Type;

const decodeHomeOwner = Schema.decodeUnknownOption(Schema.fromJsonString(HomeOwnerRuntimeState));

/**
 * Whether a server holds the Raylane home's ownership lock (an exclusive transaction on
 * `server-owner.sqlite`). A read-only read is refused with SQLITE_BUSY only while it is held.
 */
const isHomeOwnershipLocked = Effect.fn("DesktopHomeOwner.isHomeOwnershipLocked")(function* () {
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const lockPath = path.join(stateDir, "server-owner.sqlite");
  return yield* Effect.sync(() => {
    try {
      const db = new NodeSqlite.DatabaseSync(lockPath, { readOnly: true });
      try {
        db.exec("PRAGMA busy_timeout = 0");
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        return false;
      } finally {
        db.close();
      }
    } catch (cause) {
      // Anything but SQLITE_BUSY (a missing file included) leaves the decision to the backend.
      return cause instanceof Error && "errcode" in cause && cause.errcode === 5;
    }
  });
});

// A quitting app's backend holds the lock until it exits, which can outlast the relaunch of an update.
const HOME_OWNERSHIP_RELEASE_GRACE = Duration.sum(BACKEND_QUIT_STOP_TIMEOUT, Duration.seconds(3));
const HOME_OWNERSHIP_RELEASE_POLL_INTERVAL = Duration.millis(250);

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ServerRuntimeRecord));

/** A self-reported descriptor alone cannot prove that this is the owner of our home. */
export const discoverLocalServer = Effect.fn("DesktopHomeOwner.discoverLocalServer")(function* () {
  if (!(yield* isHomeOwnershipLocked())) return null;
  const fs = yield* FileSystem.FileSystem;
  const { stateDir, path } = yield* DesktopEnvironment.DesktopEnvironment;
  const recordPath = path.join(stateDir, "server-runtime.json");
  const read = fs.readFileString(recordPath).pipe(Effect.orElseSucceed(() => ""));
  const raw = yield* read;
  const record = Option.getOrNull(decodeRecord(raw));
  if (!record?.ownerId || !record.environmentId || !isProcessAlive(record.pid)) return null;
  const identity = yield* fs
    .readFileString(path.join(stateDir, "environment-id"))
    .pipe(Effect.orElseSucceed(() => ""));
  if (identity.trim() !== record.environmentId) return null;
  const live = yield* probeLocalServer(record);
  if (!live || raw !== (yield* read) || !(yield* isHomeOwnershipLocked())) return null;
  return { record, origin: live.origin };
});

/** Whether the ownership lock is free, or frees within the grace a shutting-down server needs. */
export const awaitHomeOwnershipRelease = Effect.fn("DesktopHomeOwner.awaitHomeOwnershipRelease")(
  function* () {
    while (yield* isHomeOwnershipLocked()) {
      yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
    }
    return true;
  },
  Effect.timeoutOrElse({
    duration: HOME_OWNERSHIP_RELEASE_GRACE,
    orElse: () => Effect.succeed(false),
  }),
);

/** The live server recorded as owning the desktop's Raylane home. Only call once the ownership lock is known held: a live PID alone may be reused. */
export const readLiveHomeOwner = Effect.fn("DesktopHomeOwner.readLiveHomeOwner")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const raw = yield* fs
    .readFileString(path.join(stateDir, "server-runtime.json"))
    .pipe(Effect.option);
  return Option.flatMap(raw, decodeHomeOwner).pipe(
    Option.filter((owner) => isProcessAlive(owner.pid)),
  );
});

export const homeOwnedMessage = (owner: Option.Option<HomeOwner>): string =>
  Option.match(owner, {
    onNone: () =>
      m(
        msg(
          "Another Raylane server, such as the background service, is using this data directory, or an older background service is set up for it. Stop that server or try `raylane update`. If the older launcher cannot update, run `raylane service uninstall` and optionally reinstall with `raylane service install` from a current CLI. Use `npx raylane@latest` if `raylane` is missing or outdated, and pass `--base-dir` with the service's Raylane home to each command. Then reopen Raylane. You can also set a separate RAYLANE_HOME and pair with the running server.",
        ),
      ),
    onSome: (owner) => {
      const variables = {
        pid: String(owner.pid),
        port: String(owner.port),
        version: owner.serverVersion ?? "",
      };
      if (owner.serviceManaged) {
        return owner.serverVersion
          ? m(
              msg(
                "The Raylane background service is using this Raylane home (PID {pid}, port {port}, version {version}). Stop it with `raylane service uninstall`, passing `--base-dir` with this Raylane home, and reopen Raylane. You can also set a separate RAYLANE_HOME and pair with the running server.",
              ),
              variables,
            )
          : m(
              msg(
                "The Raylane background service is using this Raylane home (PID {pid}, port {port}). Stop it with `raylane service uninstall`, passing `--base-dir` with this Raylane home, and reopen Raylane. You can also set a separate RAYLANE_HOME and pair with the running server.",
              ),
              variables,
            );
      }
      return owner.serverVersion
        ? m(
            msg(
              "Another Raylane server (for example `raylane serve`, or one started over SSH) is using this Raylane home (PID {pid}, port {port}, version {version}). If a Raylane app on another machine started it over SSH, that app restarts it: remove or disconnect that SSH environment there, or quit that app. Then stop the server, and reopen Raylane. You can also set a separate RAYLANE_HOME and pair with the running server.",
            ),
            variables,
          )
        : m(
            msg(
              "Another Raylane server (for example `raylane serve`, or one started over SSH) is using this Raylane home (PID {pid}, port {port}). If a Raylane app on another machine started it over SSH, that app restarts it: remove or disconnect that SSH environment there, or quit that app. Then stop the server, and reopen Raylane. You can also set a separate RAYLANE_HOME and pair with the running server.",
            ),
            variables,
          );
    },
  });

// @effect-diagnostics-next-line nodeBuiltinImport:off -- Authenticate synchronously before enqueuing untrusted pipe input.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@raylane/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as NodeNet from "node:net";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { isServerOwnershipHeld } from "../serverOwnership.ts";
import {
  readPersistedServerRuntimeState,
  type PersistedServerRuntimeState,
} from "../serverRuntimeState.ts";
import { hostActions, readActivity, WorkAdmission, type HostAction } from "./workAdmission.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
class ManagementError extends Schema.TaggedError<ManagementError>()("ManagementError", {
  message: Schema.String,
}) {}

type Management = {
  readonly key: Buffer;
  readonly stopped: Deferred.Deferred<void>;
  readonly admission: WorkAdmission;
};

export const management = Context.Reference<Management | undefined>(
  "raylane/localHost/Management",
  {
    defaultValue: () => undefined,
  },
);

// The launcher only sets a non-secret marker in the environment. A new bootstrap
// key arrives once over redirected stdin, never in argv or the discovery record.
export const bootstrapManager = Effect.gen(function* () {
  if ((yield* Config.String("RAYLANE_COMPONENT_MANAGER").pipe(Config.withDefault(""))) !== "1")
    return;
  delete (yield* HostProcess.Environment).RAYLANE_COMPONENT_MANAGER;
  const key = yield* Effect.callback<Buffer, ManagementError>((resume) => {
    let input = "";
    const fail = () =>
      resume(Effect.fail(new ManagementError({ message: "Invalid local manager bootstrap." })));
    const data = (chunk: Buffer) => {
      input += chunk.toString("ascii");
      if (input.length > 48) fail();
    };
    const finish = () => {
      const value = input.trim();
      if (!/^[A-Za-z0-9+/]{43}=$/u.test(value)) return fail();
      resume(Effect.succeed(Buffer.from(value, "base64")));
    };
    process.stdin.on("data", data).once("end", finish).once("error", fail);
    return Effect.sync(() => {
      process.stdin.off("data", data).off("end", finish).off("error", fail).pause();
    });
  }).pipe(Effect.timeout("10 seconds"));
  const clock = yield* Clock.Clock;
  return {
    key,
    stopped: yield* Deferred.make<void>(),
    admission: new WorkAdmission(() => clock.currentTimeMillisUnsafe()),
  };
});

type Request = {
  readonly socket: NodeNet.Socket;
  readonly action: HostAction | "pair";
  readonly challenge: string;
};

const sign = (key: Buffer, text: string) =>
  NodeCrypto.createHmac("sha256", key).update(text).digest();

function authenticate(socket: NodeNet.Socket, key: Buffer, submit: (value: Request) => void) {
  const nonce = NodeCrypto.randomBytes(16).toString("hex");
  let input = "";
  socket.setTimeout(8000, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.write(nonce + "\n");
  socket.on("data", (data) => {
    input += data.toString("ascii");
    if (input.length > 192) return void socket.destroy();
    if (!input.endsWith("\n")) return;
    socket.pause();
    const [op, clientNonce, mac, extra] = input.trim().split(" ");
    const action = [...hostActions, "pair" as const].find((value) => value === op);
    if (
      !action ||
      !clientNonce ||
      !/^[a-f0-9]{32}$/u.test(clientNonce) ||
      !mac ||
      !/^[a-f0-9]{64}$/u.test(mac) ||
      extra !== undefined
    )
      return void socket.destroy();
    const challenge = nonce + "|" + clientNonce + "|" + action;
    if (!NodeCrypto.timingSafeEqual(Buffer.from(mac, "hex"), sign(key, challenge)))
      return void socket.destroy();
    submit({ socket, action, challenge });
  });
}

export const listenForManager = Effect.fn("localHost.listen")(function* (
  record: PersistedServerRuntimeState,
  path: string,
) {
  const owner = yield* management;
  if (!owner) return;
  const sql = yield* SqlClient.SqlClient;
  const auth = yield* EnvironmentAuth;
  const { key, admission } = owner;
  const address =
    "\\\\.\\pipe\\Raylane-Host-" + NodeCrypto.createHash("sha256").update(key).digest("hex");
  const requests = yield* Queue.bounded<Request>(16);
  const sockets = new Set<NodeNet.Socket>();
  const server = NodeNet.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    authenticate(socket, key, (request) => {
      if (!Queue.offerUnsafe(requests, request)) socket.destroy();
    });
  });
  server.maxConnections = 16;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const socket of sockets) socket.destroy();
      server.close();
      key.fill(0);
    }),
  );
  yield* Effect.callback<void, ManagementError>((resume) => {
    server.once("error", () =>
      resume(
        Effect.fail(
          new ManagementError({ message: "Local server management pipe is unavailable." }),
        ),
      ),
    );
    server.listen(address, () => resume(Effect.void));
  }).pipe(Effect.orDie);

  const activity = Effect.gen(function* () {
    const counts = yield* readActivity(sql);
    return { ...counts, terminals: yield* admission.terminals };
  });
  yield* Effect.gen(function* () {
    const { action, socket, challenge } = yield* Queue.take(requests);
    if (socket.destroyed) return;
    const current = yield* readPersistedServerRuntimeState(path).pipe(Effect.option);
    if (
      current._tag !== "Some" ||
      current.value._tag !== "Some" ||
      current.value.value.ownerId !== record.ownerId ||
      !isServerOwnershipHeld(path)
    ) {
      socket.destroy();
      return;
    }
    const status = yield* admission.inspect(action === "pair" ? "status" : action, activity);
    const pairing =
      action === "pair" && (status.state === "ready" || status.state === "busy")
        ? yield* auth
            .createPairingLink({ ttl: Duration.minutes(2), label: "Local Client" })
            .pipe(Effect.option)
        : undefined;
    const payload = Buffer.from(
      encodeJson({
        ...record,
        ...status,
        clients: yield* admission.clients,
        ...(pairing?._tag === "Some" && { credential: pairing.value.credential }),
      }),
    ).toString("base64");
    const response = payload + " " + sign(key, challenge + "|" + payload).toString("hex") + "\n";
    yield* Effect.callback<void>((resume) => {
      const done = () => resume(Effect.void);
      socket.once("close", done);
      socket.end(response, done);
    }).pipe(Effect.timeoutOption("1 second"));
    if (status.state === "stopping") yield* Deferred.succeed(owner.stopped, undefined);
  }).pipe(Effect.forever, Effect.forkScoped);
});

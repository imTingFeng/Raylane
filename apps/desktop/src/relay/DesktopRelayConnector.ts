import {
  remoteControlEndpoint,
  type DesktopRelayCommandResult,
  type DesktopRelayConnectionSummary,
  type DesktopRelayConnectorEvent,
  type DesktopRelayCreateThreadInput,
  type DesktopRelayCreateThreadResult,
  type DesktopRelayEnsureTunnelInput,
  type DesktopRelayPairBeginInput,
  type DesktopRelayPairBeginResult,
  type DesktopRelayPairConfirmInput,
  type DesktopRelayRespondApprovalInput,
  type DesktopRelayRespondHostApprovalInput,
  type DesktopRelayRespondQuestionInput,
  type DesktopRelaySendMessageInput,
  type DesktopRelaySetCoordinatorInput,
  type DesktopRelayShellSnapshot,
  type DesktopRelayStreamThreadInput,
  type DesktopRelaySyncShellInput,
  type DesktopRelaySyncThreadInput,
  type DesktopRelayThreadSnapshot,
  type DesktopRelayTransportInput,
  type DesktopRelayTunnelBootstrap,
  type RemoteControlAction,
} from "@raylane/contracts";
import { RelayClientConnector, type RelayClientEvent } from "@raylane/surface-bridge/client";
import {
  exportRemoteSession,
  importRemoteSession,
  parseRemoteInvitation,
  type RelayShellSnapshot,
  type RelayThreadSnapshot,
  type SerializedRemoteSession,
} from "@raylane/surface-bridge/remote";
import { createNodeRtcPeer } from "@raylane/surface-bridge/rtc-node";
import { fromLenientJson } from "@raylane/shared/schemaJson";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import { DesktopRelayTunnel, type DesktopRelayTunnelEndpoint } from "./DesktopRelayTunnel.ts";

const EncryptedRelayVaultDocument = Schema.Struct({
  version: Schema.Literal(1),
  encryptedVault: Schema.String,
});
type EncryptedRelayVaultDocument = typeof EncryptedRelayVaultDocument.Type;

const EncryptedRelayVaultDocumentJson = fromLenientJson(EncryptedRelayVaultDocument);
const decodeEncryptedVault = Schema.decodeEffect(EncryptedRelayVaultDocumentJson);
const encodeEncryptedVault = Schema.encodeEffect(EncryptedRelayVaultDocumentJson);

const RemoteJsonWebKeySchema = Schema.Struct({
  alg: Schema.optionalKey(Schema.String),
  crv: Schema.optionalKey(Schema.String),
  d: Schema.optionalKey(Schema.String),
  dp: Schema.optionalKey(Schema.String),
  dq: Schema.optionalKey(Schema.String),
  e: Schema.optionalKey(Schema.String),
  ext: Schema.optionalKey(Schema.Boolean),
  k: Schema.optionalKey(Schema.String),
  key_ops: Schema.optionalKey(Schema.Array(Schema.String)),
  kty: Schema.optionalKey(Schema.String),
  n: Schema.optionalKey(Schema.String),
  p: Schema.optionalKey(Schema.String),
  q: Schema.optionalKey(Schema.String),
  qi: Schema.optionalKey(Schema.String),
  use: Schema.optionalKey(Schema.String),
  x: Schema.optionalKey(Schema.String),
  y: Schema.optionalKey(Schema.String),
});

const SerializedRemoteSessionSchema = Schema.Struct({
  deviceId: Schema.String,
  signingKey: Schema.String,
  writeKeyJwk: RemoteJsonWebKeySchema,
  readKeyJwk: RemoteJsonWebKeySchema,
  identityJwk: RemoteJsonWebKeySchema,
});
const SerializedRemoteSessionJson = Schema.fromJsonString(SerializedRemoteSessionSchema);
const encodeSerializedSession = Schema.encodeEffect(SerializedRemoteSessionJson);
const decodeSerializedSession = Schema.decodeEffect(SerializedRemoteSessionJson);

const PersistedRelayAccessSchema = Schema.NullOr(Schema.Literals(["read", "chat", "full"]));

const PersistedRelayConnectionRecordV2Schema = Schema.Struct({
  lanDirectEnabled: Schema.optionalKey(Schema.Boolean),
  webRtcEnabled: Schema.optionalKey(Schema.Boolean),
  autoConnect: Schema.optionalKey(Schema.Boolean),
  connectionId: Schema.String,
  endpointOrigin: Schema.String,
  routeToken: Schema.String,
  label: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  serverVersion: Schema.NullOr(Schema.String),
  access: PersistedRelayAccessSchema,
  encryptedSession: Schema.String,
});
type PersistedRelayConnectionRecordV2 = typeof PersistedRelayConnectionRecordV2Schema.Type;

const PersistedRelayConnectionRecordV1Schema = Schema.Struct({
  connectionId: Schema.String,
  endpointOrigin: Schema.String,
  routeToken: Schema.String,
  label: Schema.String,
  environmentId: Schema.NullOr(Schema.String),
  serverVersion: Schema.NullOr(Schema.String),
  access: PersistedRelayAccessSchema,
  session: SerializedRemoteSessionSchema,
});

const PersistedRelayVaultV2Schema = Schema.Struct({
  version: Schema.Literal(2),
  connections: Schema.Array(PersistedRelayConnectionRecordV2Schema),
});
type PersistedRelayVaultV2 = typeof PersistedRelayVaultV2Schema.Type;

const PersistedRelayVaultAnySchema = Schema.Union([
  PersistedRelayVaultV2Schema,
  Schema.Struct({
    version: Schema.Literal(1),
    connections: Schema.Array(PersistedRelayConnectionRecordV1Schema),
  }),
]);
const encodePersistedVaultV2 = Schema.encodeEffect(
  Schema.fromJsonString(PersistedRelayVaultV2Schema),
);
const decodePersistedVaultAny = Schema.decodeEffect(fromLenientJson(PersistedRelayVaultAnySchema));

interface ManagedRelayConnection {
  readonly connector: RelayClientConnector;
  persisted: boolean;
  /** OS safeStorage ciphertext of the SerializedRemoteSession JSON; never plaintext JWKs in memory. */
  encryptedSession?: string | undefined;
  pendingPairing: boolean;
  tunnel?: DesktopRelayTunnel | undefined;
  tunnelStarting?: Promise<DesktopRelayTunnelEndpoint> | undefined;
  registeredPeerEnvId?: string | undefined;
  registeredPeerUrl?: string | undefined;
}

export class DesktopRelayConnectorError extends Schema.TaggedError<DesktopRelayConnectorError>()(
  "DesktopRelayConnectorError",
  {
    operation: Schema.String,
    detail: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class DesktopRelayConnector extends Context.Service<
  DesktopRelayConnector,
  {
    readonly start: Effect.Effect<void>;
    readonly shutdown: Effect.Effect<void>;
    readonly listConnections: Effect.Effect<readonly DesktopRelayConnectionSummary[]>;
    readonly beginPairing: (
      input: DesktopRelayPairBeginInput,
    ) => Effect.Effect<DesktopRelayPairBeginResult, DesktopRelayConnectorError>;
    readonly confirmPairing: (
      input: DesktopRelayPairConfirmInput,
    ) => Effect.Effect<DesktopRelayConnectionSummary, DesktopRelayConnectorError>;
    readonly cancelPairing: (connectionId: string) => Effect.Effect<void>;
    readonly configureTransports: (
      input: DesktopRelayTransportInput,
    ) => Effect.Effect<DesktopRelayConnectionSummary, DesktopRelayConnectorError>;
    readonly reconnect: (
      connectionId: string,
    ) => Effect.Effect<DesktopRelayConnectionSummary, DesktopRelayConnectorError>;
    readonly disconnect: (
      connectionId: string,
    ) => Effect.Effect<DesktopRelayConnectionSummary, DesktopRelayConnectorError>;
    readonly removeConnection: (
      connectionId: string,
    ) => Effect.Effect<void, DesktopRelayConnectorError>;
    readonly ensureTunnel: (
      input: DesktopRelayEnsureTunnelInput,
    ) => Effect.Effect<DesktopRelayTunnelBootstrap, DesktopRelayConnectorError>;
    readonly syncShell: (
      input: DesktopRelaySyncShellInput,
    ) => Effect.Effect<DesktopRelayShellSnapshot, DesktopRelayConnectorError>;
    readonly syncThread: (
      input: DesktopRelaySyncThreadInput,
    ) => Effect.Effect<DesktopRelayThreadSnapshot, DesktopRelayConnectorError>;
    readonly startThreadStream: (
      input: DesktopRelayStreamThreadInput,
    ) => Effect.Effect<void, DesktopRelayConnectorError>;
    readonly stopThreadStream: (
      connectionId: string,
    ) => Effect.Effect<void, DesktopRelayConnectorError>;
    readonly sendMessage: (
      input: DesktopRelaySendMessageInput,
    ) => Effect.Effect<DesktopRelayCommandResult, DesktopRelayConnectorError>;
    readonly createThread: (
      input: DesktopRelayCreateThreadInput,
    ) => Effect.Effect<DesktopRelayCreateThreadResult, DesktopRelayConnectorError>;
    readonly respondApproval: (
      input: DesktopRelayRespondApprovalInput,
    ) => Effect.Effect<DesktopRelayCommandResult, DesktopRelayConnectorError>;
    readonly respondQuestion: (
      input: DesktopRelayRespondQuestionInput,
    ) => Effect.Effect<DesktopRelayCommandResult, DesktopRelayConnectorError>;
    readonly setCoordinator: (
      input: DesktopRelaySetCoordinatorInput,
    ) => Effect.Effect<DesktopRelayCommandResult, DesktopRelayConnectorError>;
    readonly respondHostApproval: (
      input: DesktopRelayRespondHostApprovalInput,
    ) => Effect.Effect<DesktopRelayCommandResult, DesktopRelayConnectorError>;
  }
>()("@raylane/desktop/relay/DesktopRelayConnector") {}

function toErrorDetail(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

function toSummary(entry: ManagedRelayConnection): DesktopRelayConnectionSummary {
  const snapshot = entry.connector.getSnapshot();
  const endpoint = entry.tunnel?.getEndpoint() ?? null;
  return {
    ...snapshot,
    tunnelHttpBaseUrl: endpoint?.httpBaseUrl ?? null,
    tunnelWsBaseUrl: endpoint?.wsBaseUrl ?? null,
    persisted: entry.persisted,
  };
}

function normalizeShellSnapshot(shell: RelayShellSnapshot): DesktopRelayShellSnapshot {
  return {
    seq: shell.seq,
    projects: shell.projects.map((project) => ({ id: project.id, title: project.title })),
    threads: shell.threads.map((thread) => ({
      id: thread.id,
      projectId: thread.projectId,
      title: thread.title,
      running: thread.running,
      ...(thread.model !== undefined ? { model: thread.model } : {}),
      ...(thread.coordinator !== undefined ? { coordinator: thread.coordinator } : {}),
      ...(thread.runtimeMode !== undefined ? { runtimeMode: thread.runtimeMode } : {}),
      ...(thread.interactionMode !== undefined ? { interactionMode: thread.interactionMode } : {}),
    })),
    ...(shell.hostDefaults !== undefined ? { hostDefaults: shell.hostDefaults } : {}),
    ...(shell.hostApprovals !== undefined ? { hostApprovals: shell.hostApprovals } : {}),
    ...(shell.approvalVersion !== undefined ? { approvalVersion: shell.approvalVersion } : {}),
  };
}

function normalizeThreadSnapshot(thread: RelayThreadSnapshot): DesktopRelayThreadSnapshot {
  return {
    seq: thread.seq,
    running: thread.running === true,
    historyCursor: thread.historyCursor ?? null,
    messages: thread.messages.map((message) => ({
      id: message.id,
      role: message.role,
      text: message.text,
      ...(message.attachments
        ? {
            attachments: message.attachments.map((attachment) => ({
              id: attachment.id,
              ...(attachment.name !== undefined ? { name: attachment.name } : {}),
              mimeType: attachment.mimeType,
            })),
          }
        : {}),
    })),
    cards: (thread.cards ?? []).map((card) => ({
      id: card.id,
      kind: card.kind,
      text: card.text,
      ...(card.questions
        ? {
            questions: card.questions.map((question) => ({
              id: question.id,
              text: question.text,
              options: [...question.options],
            })),
          }
        : {}),
    })),
    ...(thread.model !== undefined ? { model: thread.model } : {}),
    ...(thread.coordinator !== undefined ? { coordinator: thread.coordinator } : {}),
    ...(thread.runtimeMode !== undefined ? { runtimeMode: thread.runtimeMode } : {}),
    ...(thread.interactionMode !== undefined ? { interactionMode: thread.interactionMode } : {}),
  };
}

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const random = yield* SecureRandom.SecureRandom;
  const backendPool = yield* Effect.serviceOption(DesktopBackendPool.DesktopBackendPool);
  const localAuth = yield* Effect.serviceOption(
    DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth,
  );
  const httpClient = yield* Effect.serviceOption(HttpClient.HttpClient);
  const runtimeContext = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(runtimeContext);

  const vaultPath = path.join(environment.stateDir, "relay-connections.json");
  const vaultMutex = yield* Semaphore.make(1);
  const entries = new Map<string, ManagedRelayConnection>();
  let loaded = false;
  let vaultUnreadableDetail: string | null = null;
  let lastSyncedPrimaryOrigin: string | null = null;

  const publishEvent = (event: DesktopRelayConnectorEvent) => {
    if (typeof electronWindow.sendAll !== "function") return;
    void runPromise(
      electronWindow.sendAll(IpcChannels.RELAY_CONNECTOR_EVENT_CHANNEL, event).pipe(Effect.ignore),
    );
  };

  const pushPeerTunnelToLocalServer = (environmentId: string, url: string | null) => {
    if (Option.isNone(backendPool) || Option.isNone(localAuth) || Option.isNone(httpClient)) {
      return Effect.void;
    }
    const pool = backendPool.value;
    const auth = localAuth.value;
    const client = httpClient.value;
    return Effect.gen(function* () {
      const primary = yield* pool.primary;
      const ready = yield* primary.waitForReady(Duration.seconds(10));
      if (!ready) return;
      const config = yield* primary.currentConfig;
      if (Option.isNone(config)) return;
      const endpoint = remoteControlEndpoint(config.value.httpBaseUrl);
      const token = yield* auth.getBearerToken;
      const action: RemoteControlAction = {
        action: "register-peer-tunnel",
        environmentId,
        url,
      };
      const req = yield* HttpClientRequest.post(endpoint).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyJson(action),
      );
      yield* client.execute(req).pipe(Effect.timeout(Duration.seconds(5)));
      lastSyncedPrimaryOrigin = config.value.httpBaseUrl.href;
    }).pipe(Effect.ignore);
  };

  const syncAllPeerTunnelsIfPrimaryMoved = () => {
    if (Option.isNone(backendPool)) return;
    const pool = backendPool.value;
    void runPromise(
      Effect.gen(function* () {
        const primary = yield* pool.primary;
        const config = yield* primary.currentConfig;
        if (Option.isNone(config) || config.value.httpBaseUrl.href === lastSyncedPrimaryOrigin)
          return;
        for (const entry of entries.values()) {
          const ep = entry.tunnel?.getEndpoint();
          const envId = entry.connector.getSnapshot().environmentId;
          if (ep && envId) {
            yield* pushPeerTunnelToLocalServer(envId, ep.httpBaseUrl);
          }
        }
      }).pipe(Effect.ignore),
    );
  };

  const stopEntryTunnel = (entry: ManagedRelayConnection) => {
    const prevEnvId = entry.registeredPeerEnvId;
    const hadUrl = entry.registeredPeerUrl !== undefined;
    entry.registeredPeerEnvId = undefined;
    entry.registeredPeerUrl = undefined;
    entry.tunnelStarting = undefined;
    const existing = entry.tunnel;
    entry.tunnel = undefined;
    existing?.stop();
    if (prevEnvId && hadUrl) {
      void runPromise(pushPeerTunnelToLocalServer(prevEnvId, null));
    }
  };

  const startOrReuseTunnel = async (
    entry: ManagedRelayConnection,
  ): Promise<DesktopRelayTunnelEndpoint> => {
    const existing = entry.tunnel?.getEndpoint();
    if (existing) {
      const envId = entry.connector.getSnapshot().environmentId;
      if (
        envId &&
        (entry.registeredPeerEnvId !== envId || entry.registeredPeerUrl !== existing.httpBaseUrl)
      ) {
        entry.registeredPeerEnvId = envId;
        entry.registeredPeerUrl = existing.httpBaseUrl;
        void runPromise(pushPeerTunnelToLocalServer(envId, existing.httpBaseUrl));
      } else {
        syncAllPeerTunnelsIfPrimaryMoved();
      }
      return existing;
    }
    if (entry.tunnelStarting) return entry.tunnelStarting;
    const tunnel = new DesktopRelayTunnel(entry.connector, {
      onClosed: () => {
        if (entry.tunnel === tunnel) {
          entry.tunnel = undefined;
        }
        const envId = entry.registeredPeerEnvId;
        const hadUrl = entry.registeredPeerUrl !== undefined;
        entry.registeredPeerEnvId = undefined;
        entry.registeredPeerUrl = undefined;
        if (envId && hadUrl) {
          void runPromise(pushPeerTunnelToLocalServer(envId, null));
        }
        publishEvent({ type: "connection-updated", connection: toSummary(entry) });
      },
    });
    entry.tunnel = tunnel;
    const startPromise = tunnel
      .start()
      .then((endpoint) => {
        if (entry.tunnel !== tunnel) {
          tunnel.stop();
          throw new Error("Remote P2P tunnel was superseded.");
        }
        const envId = entry.connector.getSnapshot().environmentId;
        if (envId) {
          entry.registeredPeerEnvId = envId;
          entry.registeredPeerUrl = endpoint.httpBaseUrl;
          void runPromise(pushPeerTunnelToLocalServer(envId, endpoint.httpBaseUrl));
        }
        publishEvent({ type: "connection-updated", connection: toSummary(entry) });
        return endpoint;
      })
      .catch((error) => {
        if (entry.tunnel === tunnel) {
          entry.tunnel = undefined;
        }
        tunnel.stop();
        throw error;
      })
      .finally(() => {
        if (entry.tunnelStarting === startPromise) {
          entry.tunnelStarting = undefined;
        }
      });
    entry.tunnelStarting = startPromise;
    return startPromise;
  };

  const reconcileTunnel = (entry: ManagedRelayConnection) => {
    const snap = entry.connector.getSnapshot();
    const eligible =
      snap.phase === "connected" &&
      snap.access === "full" &&
      snap.tunnelEnabled &&
      snap.environmentId !== null;
    if (eligible) {
      if (!entry.tunnel && !entry.tunnelStarting) {
        void startOrReuseTunnel(entry).catch(() => undefined);
      } else if (entry.tunnel?.getEndpoint()) {
        syncAllPeerTunnelsIfPrimaryMoved();
      }
      return;
    }
    if (
      snap.phase === "disconnected" ||
      snap.phase === "revoked" ||
      (snap.phase === "connected" && (snap.access !== "full" || !snap.tunnelEnabled))
    ) {
      if (entry.tunnel || entry.registeredPeerUrl) {
        stopEntryTunnel(entry);
      }
    }
  };

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const entry of entries.values()) {
        stopEntryTunnel(entry);
        entry.connector.destroy();
      }
      entries.clear();
    }),
  );

  const handleConnectorEvent = (entry: ManagedRelayConnection, event: RelayClientEvent) => {
    const connectionId = entry.connector.getSnapshot().connectionId;
    if (entries.get(connectionId) !== entry) return;
    switch (event.type) {
      case "state":
        reconcileTunnel(entry);
        publishEvent({ type: "connection-updated", connection: toSummary(entry) });
        break;
      case "transport":
        entry.tunnel?.notifyTransportChanged();
        publishEvent({ type: "connection-updated", connection: toSummary(entry) });
        break;
      case "shell":
        publishEvent({
          type: "shell-updated",
          connectionId: event.connectionId,
          shell: normalizeShellSnapshot(event.shell),
        });
        break;
      case "thread":
        publishEvent({
          type: "thread-updated",
          connectionId: event.connectionId,
          threadId: event.threadId,
          thread: normalizeThreadSnapshot(event.thread),
        });
        break;
      case "stream-event":
        break;
    }
  };

  const canUseSafeStorage = Effect.suspend(() => {
    if (typeof safeStorage.isEncryptionAvailable !== "object") {
      return Effect.succeed(false);
    }
    return safeStorage.isEncryptionAvailable.pipe(Effect.orElseSucceed(() => false));
  });

  const encryptSerializedSession = Effect.fn("desktop.relayConnector.encryptSession")(function* (
    session: SerializedRemoteSession,
  ) {
    const encoded = yield* encodeSerializedSession({
      deviceId: session.deviceId,
      signingKey: session.signingKey,
      writeKeyJwk: session.writeKeyJwk,
      readKeyJwk: session.readKeyJwk,
      identityJwk: session.identityJwk,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "encrypt-session",
            detail: "Failed to encode exported relay session keys.",
            cause,
          }),
      ),
    );
    const cipherBytes = yield* safeStorage.encryptString(encoded).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "encrypt-session",
            detail: "Failed to encrypt relay session keys using OS secure storage.",
            cause,
          }),
      ),
    );
    return Base64.encode(cipherBytes);
  });

  const decryptSerializedSession = Effect.fn("desktop.relayConnector.decryptSession")(function* (
    encryptedSession: string,
  ) {
    const bytes = yield* Effect.fromResult(Base64.decode(encryptedSession)).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "decrypt-session",
            detail: "Saved relay session ciphertext is corrupted.",
            cause,
          }),
      ),
    );
    const plaintext = yield* safeStorage.decryptString(bytes).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "decrypt-session",
            detail: "Failed to decrypt saved relay session keys.",
            cause,
          }),
      ),
    );
    const decoded = yield* decodeSerializedSession(plaintext).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "decrypt-session",
            detail: "Saved relay session payload is invalid.",
            cause,
          }),
      ),
    );
    return decoded as SerializedRemoteSession;
  });

  const persistVaultLocked = Effect.fn("desktop.relayConnector.persistVault")(function* () {
    if (vaultUnreadableDetail !== null) {
      return yield* new DesktopRelayConnectorError({
        operation: "persist-vault",
        detail: `Refusing to overwrite unreadable relay vault: ${vaultUnreadableDetail}`,
      });
    }
    const encryptionReady = yield* canUseSafeStorage;
    if (!encryptionReady) {
      return false;
    }
    const persistedRecords: Array<PersistedRelayConnectionRecordV2> = [];
    for (const entry of entries.values()) {
      if (entry.pendingPairing || !entry.encryptedSession) continue;
      const snapshot = entry.connector.getSnapshot();
      if (!snapshot.endpointOrigin) continue;
      persistedRecords.push({
        connectionId: snapshot.connectionId,
        endpointOrigin: snapshot.endpointOrigin,
        routeToken: entry.connector.getRouteToken(),
        lanDirectEnabled: snapshot.lanDirectEnabled,
        webRtcEnabled: snapshot.webRtcEnabled,
        autoConnect: snapshot.phase !== "disconnected" && snapshot.phase !== "revoked",
        label: snapshot.label,
        environmentId: snapshot.environmentId,
        serverVersion: snapshot.serverVersion,
        access: snapshot.access,
        encryptedSession: entry.encryptedSession,
      });
    }
    const payload: PersistedRelayVaultV2 = { version: 2, connections: persistedRecords };
    const serializedPayload = yield* encodePersistedVaultV2(payload).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "persist-vault",
            detail: "Failed to serialize saved relay connections.",
            cause,
          }),
      ),
    );
    const encryptedBytes = yield* safeStorage.encryptString(serializedPayload).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "persist-vault",
            detail: "Failed to encrypt saved relay connections using OS secure storage.",
            cause,
          }),
      ),
    );
    const document: EncryptedRelayVaultDocument = {
      version: 1,
      encryptedVault: Base64.encode(encryptedBytes),
    };
    const encoded = yield* encodeEncryptedVault(document).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "persist-vault",
            detail: "Failed to encode encrypted relay vault.",
            cause,
          }),
      ),
    );
    const suffix = yield* random.uuidV4();
    const directory = path.dirname(vaultPath);
    const tempPath = `${vaultPath}.${process.pid}.${suffix}.tmp`;
    yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new DesktopRelayConnectorError({
            operation: "persist-vault",
            detail: "Failed to create desktop state directory for relay connections.",
            cause,
          }),
      ),
    );
    yield* Effect.gen(function* () {
      yield* fileSystem.writeFileString(tempPath, `${encoded}\n`).pipe(
        Effect.mapError(
          (cause) =>
            new DesktopRelayConnectorError({
              operation: "persist-vault",
              detail: "Failed to write encrypted relay connections file.",
              cause,
            }),
        ),
      );
      yield* fileSystem.rename(tempPath, vaultPath).pipe(
        Effect.mapError(
          (cause) =>
            new DesktopRelayConnectorError({
              operation: "persist-vault",
              detail: "Failed to finalize encrypted relay connections file.",
              cause,
            }),
        ),
      );
    }).pipe(Effect.ensuring(fileSystem.remove(tempPath, { force: true }).pipe(Effect.ignore)));
    for (const entry of entries.values()) {
      if (!entry.pendingPairing && entry.encryptedSession) {
        entry.persisted = true;
      }
    }
    return true;
  });

  const loadVaultLocked = Effect.fn("desktop.relayConnector.loadVault")(function* () {
    if (loaded) return;
    const rawResult = yield* fileSystem.readFileString(vaultPath).pipe(
      Effect.map((content) => ({ found: true as const, content })),
      Effect.catchIf(
        (cause) => cause.reason._tag === "NotFound",
        () => Effect.succeed({ found: false as const, content: "" }),
      ),
      Effect.result,
    );
    if (rawResult._tag === "Failure") {
      vaultUnreadableDetail = toErrorDetail(
        rawResult.failure,
        "Could not read existing relay connections vault.",
      );
      return;
    }
    if (!rawResult.success.found || rawResult.success.content.trim().length === 0) {
      vaultUnreadableDetail = null;
      loaded = true;
      return;
    }

    const ready = yield* canUseSafeStorage;
    if (!ready) {
      vaultUnreadableDetail =
        "OS secure storage is currently unavailable; existing saved relay connections cannot be decrypted.";
      return;
    }

    const decodedDoc = yield* decodeEncryptedVault(rawResult.success.content).pipe(Effect.option);
    if (Option.isNone(decodedDoc)) {
      vaultUnreadableDetail = "Existing relay connections vault is corrupted.";
      return;
    }
    const bytesOpt = yield* Effect.fromResult(Base64.decode(decodedDoc.value.encryptedVault)).pipe(
      Effect.option,
    );
    if (Option.isNone(bytesOpt)) {
      vaultUnreadableDetail = "Existing relay connections vault has invalid base64 payload.";
      return;
    }
    const plaintextOpt = yield* safeStorage.decryptString(bytesOpt.value).pipe(Effect.option);
    if (Option.isNone(plaintextOpt)) {
      vaultUnreadableDetail = "Failed to decrypt saved relay connections vault via OS safeStorage.";
      return;
    }
    const parsedVault = yield* decodePersistedVaultAny(plaintextOpt.value).pipe(Effect.option);
    if (Option.isNone(parsedVault)) {
      vaultUnreadableDetail = "Saved relay connections vault schema could not be decoded.";
      return;
    }

    vaultUnreadableDetail = null;
    for (const record of parsedVault.value.connections) {
      if (entries.has(record.connectionId)) continue;
      let encryptedSession: string;
      let runtimeSession: Awaited<ReturnType<typeof importRemoteSession>>;
      if ("encryptedSession" in record) {
        const decryptedOpt = yield* decryptSerializedSession(record.encryptedSession).pipe(
          Effect.option,
        );
        if (Option.isNone(decryptedOpt)) continue;
        encryptedSession = record.encryptedSession;
        const imported = yield* Effect.tryPromise({
          try: () => importRemoteSession(decryptedOpt.value, { extractable: false }),
          catch: () => undefined,
        }).pipe(Effect.option);
        if (Option.isNone(imported)) continue;
        runtimeSession = imported.value;
      } else {
        const reEncryptedOpt = yield* encryptSerializedSession(
          record.session as SerializedRemoteSession,
        ).pipe(Effect.option);
        if (Option.isNone(reEncryptedOpt)) continue;
        encryptedSession = reEncryptedOpt.value;
        const imported = yield* Effect.tryPromise({
          try: () =>
            importRemoteSession(record.session as SerializedRemoteSession, { extractable: false }),
          catch: () => undefined,
        }).pipe(Effect.option);
        if (Option.isNone(imported)) continue;
        runtimeSession = imported.value;
      }

      let managed: ManagedRelayConnection;
      const connector = new RelayClientConnector({
        connectionId: record.connectionId,
        label: record.label,
        lanDirectEnabled: "lanDirectEnabled" in record ? record.lanDirectEnabled !== false : true,
        webRtcEnabled: "webRtcEnabled" in record && record.webRtcEnabled === true,
        createPeer: createNodeRtcPeer,
        onEvent: (event) => handleConnectorEvent(managed, event),
      });
      managed = {
        connector,
        persisted: true,
        encryptedSession,
        pendingPairing: false,
      };
      entries.set(record.connectionId, managed);
      void connector
        .restoreSession({
          connectionId: record.connectionId,
          endpointOrigin: record.endpointOrigin,
          routeToken: record.routeToken,
          session: runtimeSession,
          label: record.label,
          environmentId: record.environmentId,
          serverVersion: record.serverVersion,
          access: record.access,
          autoConnect: !("autoConnect" in record) || record.autoConnect !== false,
        })
        .catch(() => undefined);
    }
    loaded = true;
  });

  const ensureLoaded = vaultMutex.withPermits(1)(loadVaultLocked());

  const requireEntry = Effect.fn("desktop.relayConnector.requireEntry")(function* (
    connectionId: string,
    operation: string,
  ) {
    yield* ensureLoaded;
    const entry = entries.get(connectionId);
    if (!entry) {
      return yield* new DesktopRelayConnectorError({
        operation,
        detail: "Relay connection not found.",
      });
    }
    return entry;
  });

  return DesktopRelayConnector.of({
    start: ensureLoaded.pipe(Effect.ignore),
    shutdown: Effect.sync(() => {
      for (const entry of entries.values()) {
        stopEntryTunnel(entry);
        entry.connector.destroy();
      }
      entries.clear();
    }),
    listConnections: Effect.gen(function* () {
      yield* ensureLoaded;
      return [...entries.values()].map(toSummary);
    }),
    beginPairing: Effect.fn("desktop.relayConnector.beginPairing")(function* (input) {
      yield* ensureLoaded;
      const invitation = yield* Effect.try({
        try: () => parseRemoteInvitation(input.invitationUrl),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "begin-pairing",
            detail: toErrorDetail(cause, "Invalid pairing link."),
            cause,
          }),
      });
      const encryptionReady = yield* canUseSafeStorage;
      let managed: ManagedRelayConnection;
      const connector = new RelayClientConnector({
        lanDirectEnabled: true,
        createPeer: createNodeRtcPeer,
        ...(input.label?.trim() ? { label: input.label.trim() } : {}),
        onEvent: (event) => handleConnectorEvent(managed, event),
      });
      managed = {
        connector,
        persisted: false,
        pendingPairing: true,
      };
      const result = yield* Effect.tryPromise({
        try: () =>
          connector.beginPairing(invitation, {
            // Only make keys extractable during initial pairing if OS safeStorage will encrypt them.
            extractable: encryptionReady,
            ...(input.label?.trim() ? { label: input.label.trim() } : {}),
          }),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "begin-pairing",
            detail: toErrorDetail(cause, "Failed to start pairing handshake."),
            cause,
          }),
      });
      if (encryptionReady) {
        const exported = yield* Effect.tryPromise({
          try: () => exportRemoteSession(result.session),
          catch: (cause) =>
            new DesktopRelayConnectorError({
              operation: "begin-pairing",
              detail: toErrorDetail(cause, "Failed to prepare encrypted session storage."),
              cause,
            }),
        });
        // Encrypt exported JWK material immediately and re-lock runtime CryptoKeys to non-extractable.
        managed.encryptedSession = yield* encryptSerializedSession(exported);
        const lockedSession = yield* Effect.tryPromise({
          try: () => importRemoteSession(exported, { extractable: false }),
          catch: (cause) =>
            new DesktopRelayConnectorError({
              operation: "begin-pairing",
              detail: toErrorDetail(cause, "Failed to lock runtime E2EE keys as non-extractable."),
              cause,
            }),
        });
        connector.replaceSession(lockedSession);
      }
      entries.set(result.connectionId, managed);
      const summary = toSummary(managed);
      publishEvent({ type: "connection-updated", connection: summary });
      return {
        connection: summary,
        sas: result.sas,
        expiresAt: result.expiresAt,
      };
    }),
    confirmPairing: Effect.fn("desktop.relayConnector.confirmPairing")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "confirm-pairing");
      yield* Effect.tryPromise({
        try: () => entry.connector.confirmPairing(input.sas),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "confirm-pairing",
            detail: toErrorDetail(cause, "Failed to confirm pairing with remote host."),
            cause,
          }),
      });
      entry.pendingPairing = false;
      if (entry.encryptedSession) {
        const persisted = yield* vaultMutex
          .withPermits(1)(persistVaultLocked())
          .pipe(Effect.orElseSucceed(() => false));
        entry.persisted = persisted;
      }
      const summary = toSummary(entry);
      publishEvent({ type: "connection-updated", connection: summary });
      return summary;
    }),
    cancelPairing: Effect.fn("desktop.relayConnector.cancelPairing")(function* (connectionId) {
      yield* ensureLoaded;
      const entry = entries.get(connectionId);
      if (!entry || !entry.pendingPairing) return;
      entry.connector.destroy();
      entries.delete(connectionId);
      publishEvent({ type: "connection-removed", connectionId });
    }),
    configureTransports: Effect.fn("desktop.relayConnector.configureTransports")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "configure-transports");
      yield* Effect.tryPromise({
        try: () => entry.connector.configureTransports(input, { background: true }),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "configure-transports",
            detail: toErrorDetail(cause, "Could not update remote transports."),
            cause,
          }),
      });
      if (entry.persisted) yield* vaultMutex.withPermits(1)(persistVaultLocked());
      return toSummary(entry);
    }),
    reconnect: Effect.fn("desktop.relayConnector.reconnect")(function* (connectionId) {
      const entry = yield* requireEntry(connectionId, "reconnect");
      yield* Effect.tryPromise({
        try: () => entry.connector.reconnect(),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "reconnect",
            detail: toErrorDetail(cause, "Failed to reconnect to remote host."),
            cause,
          }),
      });
      if (entry.persisted) yield* vaultMutex.withPermits(1)(persistVaultLocked());
      const summary = toSummary(entry);
      publishEvent({ type: "connection-updated", connection: summary });
      return summary;
    }),
    disconnect: Effect.fn("desktop.relayConnector.disconnect")(function* (connectionId) {
      const entry = yield* requireEntry(connectionId, "disconnect");
      stopEntryTunnel(entry);
      entry.connector.disconnect();
      if (entry.persisted) yield* vaultMutex.withPermits(1)(persistVaultLocked());
      const summary = toSummary(entry);
      publishEvent({ type: "connection-updated", connection: summary });
      return summary;
    }),
    removeConnection: Effect.fn("desktop.relayConnector.removeConnection")(
      function* (connectionId) {
        yield* vaultMutex.withPermits(1)(
          Effect.gen(function* () {
            yield* loadVaultLocked();
            const entry = entries.get(connectionId);
            if (!entry) return;
            entries.delete(connectionId);
            if (entry.persisted) {
              const persisted = yield* persistVaultLocked().pipe(
                Effect.tapError(() =>
                  Effect.sync(() => {
                    entries.set(connectionId, entry);
                  }),
                ),
              );
              if (!persisted) {
                entries.set(connectionId, entry);
                return yield* new DesktopRelayConnectorError({
                  operation: "remove-connection",
                  detail:
                    "OS secure storage is unavailable; cannot durably remove the saved relay connection.",
                });
              }
            }
            stopEntryTunnel(entry);
            entry.connector.destroy();
            publishEvent({ type: "connection-removed", connectionId });
          }),
        );
      },
    ),
    ensureTunnel: Effect.fn("desktop.relayConnector.ensureTunnel")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "ensure-tunnel");
      const wrapErr = (cause: unknown) =>
        new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail: toErrorDetail(cause, "Could not start the local Raylane P2P tunnel."),
          cause,
        });
      let snap = entry.connector.getSnapshot();
      if (snap.phase === "revoked") {
        return yield* new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail: "Remote host access was revoked. Pair this device again.",
        });
      }
      if (snap.phase === "disconnected" || snap.phase === "idle" || snap.phase === "error") {
        yield* Effect.tryPromise({
          try: () => entry.connector.reconnect(),
          catch: wrapErr,
        });
        snap = entry.connector.getSnapshot();
      }
      if (snap.phase === "connecting" || snap.phase === "reconnecting") {
        const deadline = (yield* Clock.currentTimeMillis) + 15_000;
        while ((yield* Clock.currentTimeMillis) < deadline) {
          snap = entry.connector.getSnapshot();
          if (
            snap.phase === "connected" ||
            snap.phase === "revoked" ||
            snap.phase === "disconnected"
          ) {
            break;
          }
          yield* Effect.sleep(Duration.millis(100));
        }
      }
      if (snap.phase !== "connected") {
        return yield* new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail: snap.lastError || "Raylane Relay connection is not connected yet.",
        });
      }
      if (snap.access !== "full" || !snap.tunnelEnabled || !snap.environmentId) {
        yield* Effect.tryPromise({
          try: () => entry.connector.refreshHostInfo(),
          catch: wrapErr,
        }).pipe(Effect.ignore);
        snap = entry.connector.getSnapshot();
      }
      if (!snap.environmentId) {
        return yield* new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail: "Remote host environment identity is not available yet.",
        });
      }
      if (!snap.tunnelEnabled) {
        return yield* new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail: "Remote host does not support full P2P tunneling. Update the host Raylane app.",
        });
      }
      if (snap.access !== "full") {
        return yield* new DesktopRelayConnectorError({
          operation: "ensure-tunnel",
          detail:
            "Set this device to Full control on the host PC to route the full workspace over P2P.",
        });
      }
      const endpoint = yield* Effect.tryPromise({
        try: () => startOrReuseTunnel(entry),
        catch: wrapErr,
      });
      let pairingCredential: string | undefined;
      let pairingExpiresAt: string | undefined;
      if (input.issuePairingCredential === true) {
        const issued = yield* Effect.tryPromise({
          try: () => entry.connector.requestTunnelBootstrap(),
          catch: wrapErr,
        });
        pairingCredential = issued.credential;
        pairingExpiresAt = issued.expiresAt;
      }
      const latest = entry.connector.getSnapshot();
      return {
        connectionId: latest.connectionId,
        environmentId: latest.environmentId ?? snap.environmentId,
        label: latest.label,
        httpBaseUrl: endpoint.httpBaseUrl,
        wsBaseUrl: endpoint.wsBaseUrl,
        transportMode: latest.transportMode,
        ...(pairingCredential !== undefined ? { pairingCredential } : {}),
        ...(pairingExpiresAt !== undefined ? { pairingExpiresAt } : {}),
      } satisfies DesktopRelayTunnelBootstrap;
    }),
    syncShell: Effect.fn("desktop.relayConnector.syncShell")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "sync-shell");
      const shell = yield* Effect.tryPromise({
        try: () =>
          entry.connector.syncShell(input.force !== undefined ? { force: input.force } : undefined),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "sync-shell",
            detail: toErrorDetail(cause, "Failed to sync projects and threads from remote host."),
            cause,
          }),
      });
      return normalizeShellSnapshot(shell);
    }),
    syncThread: Effect.fn("desktop.relayConnector.syncThread")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "sync-thread");
      const thread = yield* Effect.tryPromise({
        try: () =>
          entry.connector.syncThread(input.threadId, {
            ...(input.historyCursor !== undefined ? { historyCursor: input.historyCursor } : {}),
            ...(input.force !== undefined ? { force: input.force } : {}),
          }),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "sync-thread",
            detail: toErrorDetail(cause, "Failed to sync thread messages from remote host."),
            cause,
          }),
      });
      return normalizeThreadSnapshot(thread);
    }),
    startThreadStream: Effect.fn("desktop.relayConnector.startThreadStream")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "start-thread-stream");
      yield* Effect.tryPromise({
        try: () => entry.connector.openThreadStream(input.threadId),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "start-thread-stream",
            detail: toErrorDetail(cause, "Failed to open live stream for remote thread."),
            cause,
          }),
      });
    }),
    stopThreadStream: Effect.fn("desktop.relayConnector.stopThreadStream")(
      function* (connectionId) {
        const entry = yield* requireEntry(connectionId, "stop-thread-stream");
        entry.connector.stopThreadStream();
      },
    ),
    sendMessage: Effect.fn("desktop.relayConnector.sendMessage")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "send-message");
      return yield* Effect.tryPromise({
        try: () => entry.connector.sendMessage(input.threadId, input.text, input.commandId),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "send-message",
            detail: toErrorDetail(cause, "Failed to send message to remote host."),
            cause,
          }),
      });
    }),
    createThread: Effect.fn("desktop.relayConnector.createThread")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "create-thread");
      return yield* Effect.tryPromise({
        try: () =>
          entry.connector.createThread(input.projectId, {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.initialText !== undefined ? { initialText: input.initialText } : {}),
            ...(input.commandId !== undefined ? { commandId: input.commandId } : {}),
          }),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "create-thread",
            detail: toErrorDetail(cause, "Failed to create thread on remote host."),
            cause,
          }),
      });
    }),
    respondApproval: Effect.fn("desktop.relayConnector.respondApproval")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "respond-approval");
      return yield* Effect.tryPromise({
        try: () =>
          entry.connector.respondApproval(
            input.threadId,
            input.requestId,
            input.decision,
            input.commandId,
          ),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "respond-approval",
            detail: toErrorDetail(cause, "Failed to respond to approval on remote host."),
            cause,
          }),
      });
    }),
    respondQuestion: Effect.fn("desktop.relayConnector.respondQuestion")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "respond-question");
      return yield* Effect.tryPromise({
        try: () =>
          entry.connector.respondQuestion(
            input.threadId,
            input.requestId,
            input.answers,
            input.commandId,
          ),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "respond-question",
            detail: toErrorDetail(cause, "Failed to submit answer to remote host."),
            cause,
          }),
      });
    }),
    setCoordinator: Effect.fn("desktop.relayConnector.setCoordinator")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "set-coordinator");
      return yield* Effect.tryPromise({
        try: () => entry.connector.setCoordinator(input.threadId, input.enabled, input.commandId),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "set-coordinator",
            detail: toErrorDetail(cause, "Failed to update collaboration mode on remote host."),
            cause,
          }),
      });
    }),
    respondHostApproval: Effect.fn("desktop.relayConnector.respondHostApproval")(function* (input) {
      const entry = yield* requireEntry(input.connectionId, "respond-host-approval");
      return yield* Effect.tryPromise({
        try: () =>
          entry.connector.respondHostApproval(input.requestId, input.decision, {
            ...(input.note !== undefined ? { note: input.note } : {}),
            ...(input.commandId !== undefined ? { commandId: input.commandId } : {}),
          }),
        catch: (cause) =>
          new DesktopRelayConnectorError({
            operation: "respond-host-approval",
            detail: toErrorDetail(cause, "Failed to resolve host approval on remote host."),
            cause,
          }),
      });
    }),
  });
});

export const layer = Layer.effect(DesktopRelayConnector, make);

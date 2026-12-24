import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  beginPair,
  exchangeKeys,
  exportRemoteSession,
  identityKeys,
  publicKey,
} from "@raylane/surface-bridge/remote";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { make } from "./DesktopRelayConnector.ts";

it.effect(
  "keeps transport preferences and a manual disconnect across encrypted vault reloads",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped();
      const stateDir = path.join(baseDir, "userdata");
      yield* fs.makeDirectory(stateDir, { recursive: true });
      const vaultPath = path.join(stateDir, "relay-connections.json");
      // Opaque handles stand in for OS ciphertext. Even test keys stay off disk.
      const secrets = new Map<number, string>();
      const protect = (text: string) => {
        const handle = secrets.size + 1;
        secrets.set(handle, text);
        return Uint8Array.of(handle);
      };
      const dependencies = Layer.mergeAll(
        DesktopEnvironment.layer({
          dirname: baseDir,
          homeDirectory: baseDir,
          platform: "win32",
          processArch: "x64",
          appVersion: "1.0.0",
          appPath: baseDir,
          isPackaged: true,
          resourcesPath: baseDir,
          runningUnderArm64Translation: false,
        }).pipe(Layer.provide(DesktopConfig.layerTest({ RAYLANE_HOME: baseDir }))),
        Layer.mock(ElectronWindow.ElectronWindow, { sendAll: () => Effect.void }),
        Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
          isEncryptionAvailable: Effect.succeed(true),
          encryptString: (text) => Effect.succeed(protect(text)),
          decryptString: (bytes) => Effect.succeed(secrets.get(bytes[0] ?? 0) ?? ""),
          selectedStorageBackend: Effect.succeedNone,
        }),
      );
      const encryptedSession = yield* Effect.promise(async () => {
        const pair = await beginPair(
          {
            code: "a".repeat(43),
            hostKey: await publicKey((await exchangeKeys()).publicKey),
            signingKey: await publicKey((await identityKeys()).publicKey),
            expiresAt: 4_000_000_000_000,
          },
          { extractable: true },
        );
        return Base64.encode(protect(JSON.stringify(await exportRemoteSession(pair.session))));
      });
      const connectionId = "saved-device";
      const record = {
        connectionId,
        encryptedSession,
        label: "Fixture",
        routeToken: "r".repeat(32),
        endpointOrigin: "https://relay.example",
        autoConnect: false,
        environmentId: null,
        serverVersion: null,
        access: "read",
        lastP2pMesh: { retired: true },
      };
      const encryptedVault = Base64.encode(
        protect(JSON.stringify({ version: 2, connections: [record] })),
      );
      yield* fs.writeFileString(vaultPath, JSON.stringify({ version: 1, encryptedVault }));
      yield* Effect.gen(function* () {
        const first = yield* make;
        const [existing] = yield* first.listConnections;
        assert.equal(existing?.phase, "disconnected");
        assert.equal(existing?.hasRouteToken, true);
        assert.isFalse(JSON.stringify(existing).includes(record.routeToken));
        assert.isFalse(Object.hasOwn(existing ?? {}, "encryptedSession"));
        assert.isFalse(Object.hasOwn(existing ?? {}, "hostToken"));
        assert.equal(existing?.lanDirectEnabled, true);
        assert.equal(existing?.webRtcEnabled, false);
        yield* first.configureTransports({
          connectionId,
          lanDirectEnabled: false,
          webRtcEnabled: true,
        });
        yield* first.disconnect(connectionId);
        yield* first.shutdown;
        const stored = yield* fs.readFileString(vaultPath);
        assert.isFalse(stored.includes("relay.example"));
        assert.isFalse(stored.includes("writeKeyJwk"));
        const latest = secrets.get(secrets.size) ?? "";
        assert.isFalse(latest.includes("lastP2pMesh"));
        assert.isFalse(latest.includes("sdp"));
        const second = yield* make;
        const [reloaded] = yield* second.listConnections;
        assert.equal(reloaded?.phase, "disconnected");
        assert.equal(reloaded?.lanDirectEnabled, false);
        assert.equal(reloaded?.webRtcEnabled, true);
        yield* second.removeConnection(connectionId);
        const third = yield* make;
        assert.deepEqual(yield* third.listConnections, []);
      }).pipe(Effect.provide(dependencies));
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

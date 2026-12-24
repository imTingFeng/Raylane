import * as NodeSqlite from "node:sqlite";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A real loopback listener verifies redirect handling.
import * as NodeHttp from "node:http";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@raylane/contracts";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopHomeOwner from "./DesktopHomeOwner.ts";

const withTempHome = <A, E>(
  run: (
    userdata: string,
  ) => Effect.Effect<
    A,
    E,
    DesktopEnvironment.DesktopEnvironment | FileSystem.FileSystem | Path.Path
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-desktop-home-owner-" });
    yield* fs.makeDirectory(`${home}/userdata`, { recursive: true });
    return yield* run(`${home}/userdata`).pipe(
      Effect.provide(
        DesktopEnvironment.layer({
          dirname: "/repo/apps/desktop/src",
          homeDirectory: home,
          platform: "linux",
          processArch: "x64",
          appVersion: "0.0.0",
          appPath: "/repo",
          isPackaged: true,
          resourcesPath: "/missing/resources",
          runningUnderArm64Translation: false,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(NodeServices.layer, DesktopConfig.layerTest({ RAYLANE_HOME: home })),
          ),
        ),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer));

const readOwnerWithRuntimeFile = (contents: string | undefined) =>
  withTempHome((userdata) =>
    Effect.gen(function* () {
      if (contents !== undefined) {
        yield* (yield* FileSystem.FileSystem).writeFileString(
          `${userdata}/server-runtime.json`,
          contents,
        );
      }
      return yield* DesktopHomeOwner.readLiveHomeOwner();
    }),
  );

describe("DesktopHomeOwner.readLiveHomeOwner", () => {
  it.effect("reports a live server recorded in server-runtime.json", () =>
    Effect.gen(function* () {
      const owner = yield* readOwnerWithRuntimeFile(
        JSON.stringify({
          version: 1,
          pid: process.pid,
          port: 3790,
          origin: "http://127.0.0.1:3790",
          startedAt: "2026-01-01T00:00:00.000Z",
          serverVersion: "1.2.3",
        }),
      );
      assert.deepStrictEqual(
        owner,
        Option.some({ pid: process.pid, port: 3790, serverVersion: "1.2.3" }),
      );
      assert.include(
        DesktopHomeOwner.homeOwnedMessage(owner),
        `PID ${process.pid}, port 3790, version 1.2.3`,
      );
    }),
  );

  it.effect("ignores a missing, malformed or dead owner record", () =>
    Effect.gen(function* () {
      assert.isTrue(Option.isNone(yield* readOwnerWithRuntimeFile(undefined)));
      assert.isTrue(Option.isNone(yield* readOwnerWithRuntimeFile("{not json")));
      assert.isTrue(
        Option.isNone(yield* readOwnerWithRuntimeFile(JSON.stringify({ pid: 0, port: 3790 }))),
      );
    }),
  );
});

describe("DesktopHomeOwner.discoverLocalServer", () => {
  it.effect("verifies the locked home and refuses mismatches, redirects and stale records", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        let redirect = false;
        let environmentId = "paired-environment";
        const requests: string[] = [];
        const server = NodeHttp.createServer((request, response) => {
          requests.push(request.url ?? "");
          if (redirect) {
            response.writeHead(302, { Location: "/unexpected" }).end();
            return;
          }
          response.setHeader("content-type", "application/json");
          response.end(
            JSON.stringify({
              environmentId,
              label: "Local host",
              platform: { os: "windows", arch: "x64" },
              runtimeMode: "service",
              serverVersion: "1.2.3",
              capabilities: { repositoryIdentity: true },
              orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
            }),
          );
        });
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve, reject) =>
              server.once("error", reject).listen(0, "127.0.0.1", resolve),
            ),
        );
        try {
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("Expected loopback TCP");
          const port = address.port;
          const record = {
            version: 1,
            ownerId: "current",
            environmentId,
            pid: process.pid,
            startedAt: "2026-01-01T00:00:00Z",
            port,
            origin: "http://invalid.example",
            serverVersion: "1.2.3",
            runtimeMode: "service",
            serviceManaged: true,
            orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          };
          yield* fs.writeFileString(`${userdata}/environment-id`, environmentId);
          const runtimeFile = `${userdata}/server-runtime.json`;
          yield* fs.writeFileString(runtimeFile, JSON.stringify(record));
          assert.isNull(yield* DesktopHomeOwner.discoverLocalServer());
          const lock = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
          try {
            lock.exec("BEGIN EXCLUSIVE;");
            const live = yield* DesktopHomeOwner.discoverLocalServer();
            assert.equal(live?.origin, `http://127.0.0.1:${port}`);
            assert.equal(live?.record.runtimeMode, "service");
            environmentId = "different";
            assert.isNull(yield* DesktopHomeOwner.discoverLocalServer());
            redirect = true;
            assert.isNull(yield* DesktopHomeOwner.discoverLocalServer());
            yield* fs.writeFileString(runtimeFile, JSON.stringify({ ...record, port: 70000 }));
            assert.isNull(yield* DesktopHomeOwner.discoverLocalServer());
            yield* fs.writeFileString(
              runtimeFile,
              JSON.stringify({ ...record, environmentId: undefined }),
            );
            assert.isNull(yield* DesktopHomeOwner.discoverLocalServer());
            assert.deepEqual(requests, Array(3).fill("/.well-known/raylane/environment"));
          } finally {
            lock.close();
          }
        } finally {
          server.close();
        }
      }),
    ),
  );
});

describe("DesktopHomeOwner.awaitHomeOwnershipRelease", () => {
  it.effect("waits for a shutting-down owner to release the lock, then gives up", () =>
    withTempHome((userdata) =>
      Effect.gen(function* () {
        assert.isTrue(yield* DesktopHomeOwner.awaitHomeOwnershipRelease());

        const lock = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        lock.exec("BEGIN EXCLUSIVE;");
        const released = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("5 seconds");
        lock.close();
        yield* TestClock.adjust("1 second");
        assert.isTrue(yield* Fiber.join(released));

        const held = new NodeSqlite.DatabaseSync(`${userdata}/server-owner.sqlite`);
        held.exec("BEGIN EXCLUSIVE;");
        const owned = yield* Effect.forkChild(DesktopHomeOwner.awaitHomeOwnershipRelease());
        yield* TestClock.adjust("1 minute");
        assert.isFalse(yield* Fiber.join(owned));
        held.close();
      }),
    ),
  );
});

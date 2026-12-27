import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@raylane/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import {
  findInstallation,
  hasComponents,
  isComponentPage,
  manageLocalComponent,
} from "./localComponents.ts";

const execFile = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  execFile,
}));

const current = {
  directory: "1.0.0-local.1-0123456789abcdef",
  protocol: 2,
  control: 1,
};

describe("Windows component controls", () => {
  it.effect("pairs with the verified host once and retries only crashed reads", () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* files.realPath(yield* files.makeTempDirectoryScoped());
      const client = path.join(root, "Client", current.directory, "Raylane Client.exe");
      const server = path.join(root, "Server", current.directory, "RaylaneServer.exe");
      for (const file of [client, server, path.join(root, "Raylane.exe")]) {
        yield* files.makeDirectory(path.dirname(file), { recursive: true });
        yield* files.writeFileString(file, "");
      }
      yield* files.writeFileString(
        path.join(root, "components.json"),
        JSON.stringify({
          schema: 1,
          product: "Raylane Components",
          client: current,
          server: current,
        }),
      );
      const run = (action: string) =>
        manageLocalComponent
          .handler(action, {
            sender: { id: 1 },
            senderFrame: { url: "raylane://app/" },
          })
          .pipe(
            Effect.provideService(HostProcess.ExecutablePath, client),
            Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
              platform: "win32",
              clientOnly: true,
              isPackaged: true,
            } as DesktopEnvironment.DesktopEnvironment["Service"]),
          );
      const options = {
        installed: true,
        launch: "both",
        stopOnQuit: false,
        signInClient: false,
        signInServer: false,
      };
      const status = { state: "ready", environmentId: "lab", origin: "http://127.0.0.1:4567" };
      const context = { ...options, ...status };
      const pairUrl = status.origin + "/#token=fixture";
      const commands: string[] = [];
      const respond = (reply: object | number) => {
        execFile.mockImplementationOnce((_file, args: string[], _settings, done) => {
          commands.push(args.join(" "));
          if (typeof reply === "number") done({ code: reply }, "");
          else done(null, JSON.stringify(reply));
        });
      };
      respond({ pairUrl, context });
      assert.deepEqual(yield* run("pair"), { ...context, pairUrl });
      assert.deepEqual(commands.splice(0), ["--control pair"]);
      respond({ pairUrl: null, context });
      assert.deepEqual(yield* run("pair"), context);
      respond({ pairUrl, context: { ...context, origin: "http://127.0.0.1:1234" } });
      assert.isTrue(yield* Effect.isFailure(run("pair")));
      respond(0xc0000005);
      assert.isTrue(yield* Effect.isFailure(run("pair")));
      assert.deepEqual(commands.splice(0), Array(3).fill("--control pair"));

      respond({ pairUrl });
      respond(-1073741819);
      respond(options);
      respond(0xc0000005);
      respond(status);
      assert.deepEqual(yield* run("pair"), { ...context, pairUrl });
      assert.deepEqual(commands.splice(0), [
        "--control pair",
        "--preferences settings",
        "--preferences settings",
        "--control status",
        "--control status",
      ]);
      respond(0xc0000005);
      respond(0xc0000005);
      assert.isTrue(yield* Effect.isFailure(run("status")));
      assert.equal(commands.splice(0).length, 2);
      respond(1);
      assert.isTrue(yield* Effect.isFailure(run("status")));
      assert.equal(commands.length, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
  it("only accepts the packaged app origin", () => {
    assert.isTrue(isComponentPage({ url: "raylane://app/settings/connections" }));
    for (const url of [
      "raylane://app.invalid/",
      "raylane://user@app/",
      "raylane://app:7000/",
      "https://app/",
      "http://127.0.0.1:3000/",
      "file:///test.html",
      "data:text/html,",
      "about:srcdoc",
      "raylane://preview/asset",
      "invalid",
      null,
    ])
      assert.isFalse(isComponentPage({ url }));
  });

  it.effect(
    "keeps all other shells remote-only and rejects untrusted actions before execution",
    () =>
      Effect.gen(function* () {
        const files = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* files.realPath(
          yield* files.makeTempDirectoryScoped({ prefix: "component-ipc-" }),
        );
        const directory = path.join(root, "Client", current.directory);
        const executable = path.join(directory, "Raylane Client.exe");
        const launcher = path.join(root, "Raylane.exe");
        const record = path.join(root, "components.json");
        const store = (clientRole: unknown, serverRole: unknown) =>
          files.writeFileString(
            record,
            JSON.stringify({
              schema: 1,
              product: "Raylane Components",
              client: clientRole,
              server: serverRole,
            }),
          );
        yield* files.makeDirectory(directory, { recursive: true });
        yield* files.writeFileString(executable, "");
        yield* files.writeFileString(launcher, "");
        assert.isNull(findInstallation(executable));
        yield* store(current, null);
        assert.deepEqual(findInstallation(executable), { launcher, server: null });
        yield* store(current, current);
        assert.deepEqual(findInstallation(executable), {
          launcher,
          server: path.join(root, "Server", current.directory, "RaylaneServer.exe"),
        });

        const provide = (platform: string, clientOnly: boolean, isPackaged: boolean) =>
          Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
            platform,
            clientOnly,
            isPackaged,
          } as DesktopEnvironment.DesktopEnvironment["Service"]);
        const installed = hasComponents
          .handler()
          .pipe(Effect.provideService(HostProcess.ExecutablePath, executable));
        assert.isTrue(yield* installed.pipe(provide("win32", true, true)));
        assert.isFalse(yield* installed.pipe(provide("win32", false, true)));
        assert.isFalse(yield* installed.pipe(provide("win32", true, false)));
        assert.isFalse(yield* installed.pipe(provide("darwin", true, true)));
        for (const [action, url] of [
          ["start", "https://example.com/"],
          ["pair", "about:srcdoc"],
          ["maintain", "raylane://app/"],
          ["on-quit", "raylane://app/"],
          ["--control exit", "raylane://app/"],
          [{ action: "start", path: launcher }, "raylane://app/"],
        ]) {
          const outcome = yield* manageLocalComponent
            .handler(action, { sender: { id: 1 }, senderFrame: { url } })
            .pipe(
              Effect.provideService(HostProcess.ExecutablePath, executable),
              provide("win32", true, true),
              Effect.result,
            );
          assert.equal(outcome._tag, "Failure");
        }

        yield* store({ ...current, directory: "2.0.0-0123456789abcdef" }, current);
        assert.throws(() => findInstallation(executable));
        yield* store(current, { ...current, directory: "../untrusted" });
        assert.throws(() => findInstallation(executable));
        yield* store(current, { ...current, protocol: 99 });
        assert.throws(() => findInstallation(executable));
        yield* store(current, current);
        yield* files.writeFileString(path.join(root, ".components-transaction.json"), "{}");
        assert.throws(() => findInstallation(executable));
        assert.isFalse(yield* installed.pipe(provide("win32", true, true)));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

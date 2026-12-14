import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@cobyte/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import {
  findInstallation,
  hasComponents,
  isComponentPage,
  manageLocalComponent,
} from "./localComponents.ts";

const current = {
  directory: "1.0.0-local.1-0123456789abcdef",
  protocol: 2,
  control: 1,
};

describe("Windows component controls", () => {
  it("only accepts the packaged app origin", () => {
    assert.isTrue(isComponentPage({ url: "cobyte://app/settings/connections" }));
    for (const url of [
      "cobyte://app.invalid/",
      "cobyte://user@app/",
      "cobyte://app:7000/",
      "https://app/",
      "http://127.0.0.1:3000/",
      "file:///test.html",
      "data:text/html,",
      "about:srcdoc",
      "cobyte://preview/asset",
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
        const launcher = path.join(root, "CoByte.exe");
        const record = path.join(root, "components.json");
        const store = (clientRole: unknown, serverRole: unknown) =>
          files.writeFileString(
            record,
            JSON.stringify({
              schema: 1,
              product: "CoByte Components Preview",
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
          server: path.join(root, "Server", current.directory, "CoByteServer.exe"),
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
          ["maintain", "cobyte://app/"],
          ["on-quit", "cobyte://app/"],
          ["--control exit", "cobyte://app/"],
          [{ action: "start", path: launcher }, "cobyte://app/"],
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

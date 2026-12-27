// @effect-diagnostics nodeBuiltinImport:off -- Sign a temporary UI bundle for the cold-start protocol test.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@raylane/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

const { cacheSizeMock, handleMock, netFetchMock, unhandleMock } = vi.hoisted(() => ({
  cacheSizeMock: vi.fn<() => Promise<number>>(),
  handleMock: vi.fn(),
  netFetchMock: vi.fn(),
  unhandleMock: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: { on: vi.fn(), removeListener: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  net: { fetch: netFetchMock },
  session: { defaultSession: { getCacheSize: cacheSizeMock } },
  protocol: { handle: handleMock, unhandle: unhandleMock },
}));

import * as ElectronProtocol from "./ElectronProtocol.ts";

const layerProtocol = ElectronProtocol.layer.pipe(Layer.provide(NodeServices.layer));

describe("ElectronProtocol", () => {
  beforeEach(() => {
    cacheSizeMock.mockReset().mockResolvedValue(0);
    handleMock.mockReset();
    netFetchMock.mockReset();
    unhandleMock.mockReset();
  });

  it.effect("serves signed HTML and its assets together on the very first navigation", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const stateDir = yield* fs.makeTempDirectoryScoped();
      const version = "0.1.0-local.33";
      const directory = `${stateDir}/ui/${version}`;
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* fs.writeFileString(`${stateDir}/index.html`, "bundled");
      const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
      });
      vi.stubGlobal("__RAYLANE_LOCAL_UI_KEY__", publicKey.export({ format: "jwk" }).n);
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
      const html = '<head></head><script src="/signed.js"></script>';
      const js = "export default 42";
      const header = JSON.stringify({
        version,
        files: [
          ["index.html", html.length],
          ["signed.js", js.length],
        ],
      });
      const body = Buffer.from(header + "\n" + html + js);
      const signature = NodeCrypto.sign("sha256", body, privateKey);
      yield* fs.writeFile(`${directory}/current.ui`, Buffer.concat([signature, body]));
      let handler: ((request: Request) => Promise<Response>) | undefined;
      handleMock.mockImplementation((_scheme, nextHandler) => {
        handler = nextHandler;
      });
      const protocol = yield* ElectronProtocol.ElectronProtocol;
      yield* protocol.registerDesktopProtocol({
        scheme: "raylane",
        assetDirectory: stateDir,
        identityFrontendApiHostname: undefined,
        localUi: { stateDir, version },
      });
      const request = (path: string) =>
        Effect.promise(() =>
          handler!(new Request("raylane://app/" + path)).then((response) => response.text()),
        );
      const page = yield* request("workspace");
      assert.include(page, signature.toString("base64"));
      assert.include(page, "/signed.js");
      assert.equal(yield* request("signed.js"), js);
    }).pipe(
      Effect.provide(Layer.merge(layerProtocol, NodeServices.layer)),
      Effect.provideService(HostProcess.Platform, "win32"),
    ),
  );

  it.effect("serves the bundled client while the Windows HTTP cache is still opening", () =>
    Effect.gen(function* () {
      const cache = Promise.withResolvers<number>();
      cacheSizeMock.mockReturnValueOnce(cache.promise);
      const fileSystem = yield* FileSystem.FileSystem;
      const directory = yield* fileSystem.makeTempDirectoryScoped();
      yield* fileSystem.writeFileString(`${directory}/index.html`, "<html>app</html>");
      yield* fileSystem.writeFileString(`${directory}/app.js`, "export default 1;");
      let handler: ((request: Request) => Promise<Response>) | undefined;
      handleMock.mockImplementation((_scheme, nextHandler) => {
        handler = nextHandler;
      });
      const protocol = yield* ElectronProtocol.ElectronProtocol;
      yield* protocol.registerDesktopProtocol({
        scheme: "raylane",
        assetDirectory: directory,
        identityFrontendApiHostname: undefined,
      });
      const request = (pathname: string, init?: RequestInit) =>
        Effect.promise(() => handler!(new Request(`raylane://app${pathname}`, init)));

      const page = yield* request("/settings/connections");
      assert.equal(cacheSizeMock.mock.calls.length, 1);
      cache.resolve(0);
      assert.equal(yield* Effect.promise(() => page.text()), "<html>app</html>");
      assert.include(page.headers.get("content-security-policy") ?? "", "default-src 'self'");
      const dottedRoute = yield* request("/environment/thread.with.dots", {
        headers: { accept: "text/html" },
      });
      assert.equal(yield* Effect.promise(() => dottedRoute.text()), "<html>app</html>");

      const script = yield* request("/app.js?v=1");
      assert.equal(yield* Effect.promise(() => script.text()), "export default 1;");
      assert.include(script.headers.get("content-type") ?? "", "javascript");

      assert.equal((yield* request("/missing.js")).status, 404);
      assert.equal((yield* request("/%2e%2e%2fsecret.txt")).status, 404);
      assert.equal((yield* request("/%invalid")).status, 400);
      assert.equal((yield* request("/", { method: "POST" })).status, 405);
      assert.equal(netFetchMock.mock.calls.length, 0);
    }).pipe(
      Effect.provide(Layer.merge(layerProtocol, NodeServices.layer)),
      Effect.provideService(HostProcess.Platform, "win32"),
    ),
  );

  it.effect("proxies the stable renderer origin to the current app server", () =>
    Effect.gen(function* () {
      let handler: ((request: Request) => Promise<Response>) | undefined;
      handleMock.mockImplementation((_scheme, nextHandler) => {
        handler = nextHandler;
      });
      netFetchMock.mockResolvedValue(new Response("ok"));

      yield* Effect.scoped(
        Effect.gen(function* () {
          const protocol = yield* ElectronProtocol.ElectronProtocol;
          yield* protocol.registerDesktopProtocol({
            scheme: "raylane-dev",
            targetOrigin: new URL("http://127.0.0.1:3773/"),
            identityFrontendApiHostname: "clerk.cobyte.didyou.eat",
          });
          assert.isDefined(handler);

          const response = yield* Effect.promise(() =>
            handler!(
              new Request("raylane-dev://app/api/health?verbose=1", {
                headers: {
                  accept: "application/json",
                  origin: "raylane-dev://app",
                  referer: "raylane-dev://app/",
                  "sec-fetch-site": "same-origin",
                },
              }),
            ),
          );
          assert.equal(yield* Effect.promise(() => response.text()), "ok");
          assert.include(
            response.headers.get("content-security-policy") ?? "",
            "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://clerk.cobyte.didyou.eat https://challenges.cloudflare.com",
          );
          assert.include(
            response.headers.get("content-security-policy") ?? "",
            "connect-src 'self' blob: http: https: ws: wss:",
          );
          assert.include(
            response.headers.get("content-security-policy") ?? "",
            "img-src 'self' raylane-dev: blob: data: http: https:",
          );
          assert.include(
            response.headers.get("content-security-policy") ?? "",
            "font-src 'self' raylane-dev: data:",
          );
        }),
      );

      assert.deepEqual(
        handleMock.mock.calls.map((call) => call[0]),
        ["raylane-dev"],
      );
      assert.equal(netFetchMock.mock.calls[0]?.[0], "http://127.0.0.1:3773/api/health?verbose=1");
      const forwardedHeaders = new Headers(netFetchMock.mock.calls[0]?.[1]?.headers);
      assert.equal(forwardedHeaders.get("accept"), "application/json");
      assert.isNull(forwardedHeaders.get("origin"));
      assert.isNull(forwardedHeaders.get("referer"));
      assert.isNull(forwardedHeaders.get("sec-fetch-site"));
      assert.deepEqual(unhandleMock.mock.calls, [["raylane-dev"]]);
    }).pipe(Effect.provide(layerProtocol)),
  );

  it.effect("keeps proxied paths on the configured server", () =>
    Effect.gen(function* () {
      let handler: ((request: Request) => Promise<Response>) | undefined;
      handleMock.mockImplementation((_scheme, nextHandler) => {
        handler = nextHandler;
      });
      netFetchMock.mockImplementation(async () => new Response("ok"));

      yield* Effect.scoped(
        Effect.gen(function* () {
          const protocol = yield* ElectronProtocol.ElectronProtocol;
          yield* protocol.registerDesktopProtocol({
            scheme: "raylane-dev",
            targetOrigin: new URL("http://127.0.0.1:5733/"),
            identityFrontendApiHostname: undefined,
          });
          yield* Effect.promise(() =>
            handler!(new Request("raylane-dev://app//example.com/src/main.tsx?t=1")),
          );
          yield* Effect.promise(() => handler!(new Request("raylane-dev://app/\\example.com/")));
        }),
      );

      assert.deepEqual(
        netFetchMock.mock.calls.map((call) => call[0]),
        [
          "http://127.0.0.1:5733//example.com/src/main.tsx?t=1",
          "http://127.0.0.1:5733//example.com/",
        ],
      );
    }).pipe(Effect.provide(layerProtocol)),
  );

  it.effect("rejects custom protocol requests for another host", () =>
    Effect.gen(function* () {
      let handler: ((request: Request) => Promise<Response>) | undefined;
      handleMock.mockImplementation((_scheme, nextHandler) => {
        handler = nextHandler;
      });

      const response = yield* Effect.scoped(
        Effect.gen(function* () {
          const protocol = yield* ElectronProtocol.ElectronProtocol;
          yield* protocol.registerDesktopProtocol({
            scheme: "raylane",
            targetOrigin: new URL("http://127.0.0.1:3773/"),
            identityFrontendApiHostname: undefined,
          });
          return yield* Effect.promise(() => handler!(new Request("raylane://other/")));
        }),
      );

      assert.equal(response.status, 404);
      assert.equal(netFetchMock.mock.calls.length, 0);
    }).pipe(Effect.provide(layerProtocol)),
  );
});

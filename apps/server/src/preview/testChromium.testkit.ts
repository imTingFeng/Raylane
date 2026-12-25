import * as HostProcess from "@raylane/shared/HostProcess";
import * as Effect from "effect/Effect";
import { chromium, type Browser, type BrowserServer } from "playwright-core";
import { afterAll } from "vite-plus/test";

// One browser per suite, with a separate context per test. On Windows keep the
// child handle: Playwright's synchronous taskkill fallback can block the worker.
export function testChromium(args: string[] = []) {
  let browser: Promise<Browser> | undefined;
  let server: BrowserServer | undefined;
  const launch = async () => {
    if (HostProcess.Platform.defaultValue() !== "win32")
      return chromium.launch({ headless: true, args });
    server = await chromium.launchServer({ host: "127.0.0.1", headless: true, args });
    return chromium.connect(server.wsEndpoint());
  };

  afterAll(async () => {
    if (!browser) return;
    if (!server) {
      await (await browser).close();
      return;
    }
    const ownedServer = server;
    const child = ownedServer.process();
    const watchdog = Effect.gen(function* () {
      yield* Effect.sleep("15 seconds");
      if (child.exitCode === null && child.signalCode === null) {
        yield* Effect.logWarning("Chromium did not exit after 15s. Terminating the test child.");
        child.kill();
      }
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.forkScoped(watchdog);
          yield* Effect.promise(() => ownedServer.close());
        }),
      ),
    );
  });

  return () => (browser ??= launch());
}

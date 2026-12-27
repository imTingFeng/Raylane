// @effect-diagnostics nodeBuiltinImport:off -- A detached Windows child cannot use the scoped spawner.
import * as NodeChildProcess from "node:child_process";
import * as NodeStream from "node:stream";
import * as Effect from "effect/Effect";
import type { DesktopBackendStartConfig } from "./DesktopBackendManager.ts";

/** Signal zero checks existence only. It never authorizes terminating the process. */
export const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/** Keep credentials off the command line and leave no client pipes open after bootstrap. */
export function startBackgroundProcess(
  config: DesktopBackendStartConfig,
  bootstrapJson: string,
): Promise<NodeChildProcess.ChildProcess & { pid: number }> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(config.executablePath, config.args, {
      cwd: config.cwd,
      env: config.extendEnv ? { ...process.env, ...config.env } : config.env,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "pipe"],
    });
    const fail = (cause: Error) => {
      if (child.pid && child.exitCode === null) child.kill();
      reject(cause);
    };
    child.once("error", fail);
    const input = child.stdio[3];
    if (!(input instanceof NodeStream.Writable)) {
      fail(new Error("The background server bootstrap pipe is unavailable."));
      return;
    }
    input.once("error", fail);
    child.once("spawn", () => {
      input.end(bootstrapJson + "\n", () => {
        if (!child.pid) {
          fail(new Error("The background server did not start."));
          return;
        }
        child.unref();
        resolve(child as NodeChildProcess.ChildProcess & { pid: number });
      });
    });
  });
}

export const awaitBackgroundExit = Effect.fn("desktop.background.awaitExit")(function* (
  pid: number,
) {
  while (isProcessAlive(pid)) yield* Effect.sleep("500 millis");
});

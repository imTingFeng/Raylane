// @effect-diagnostics nodeBuiltinImport:off -- Local Windows build tool.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Effect from "effect/Effect";
import { clientDirTrustsLocalUiKey, resolveLocalHotVersion } from "./lib/local-hot-update.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
export function localUiDirectory(version: string) {
  const defaultHome = NodePath.join(NodeOS.homedir(), ".raylane");
  const home = NodeProcess.env.RAYLANE_HOME || defaultHome;
  // Commands run by the standalone Server inherit its own profile, one level below Client's parent.
  const inherited = NodePath.relative(NodePath.join(defaultHome, "server"), home) === "";
  return NodePath.join(inherited ? defaultHome : home, "client", "ui", version);
}

export function localUiKey(digest?: string) {
  return NodeChildProcess.execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      NodePath.join(root, "scripts/raylane-sign.ps1"),
      ...(digest ? [digest] : []),
    ],
    { windowsHide: true, encoding: "utf8" },
  ).trim();
}

function publish(version: string, directory: string) {
  const dist = NodePath.join(root, "apps/web/dist-client");
  const files = NodeFS.readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
    .map((entry) => {
      const path = NodePath.join(entry.parentPath, entry.name);
      return {
        name: NodePath.relative(dist, path).replaceAll("\\", "/"),
        data: NodeFS.readFileSync(path),
      };
    });
  if (!files.some((f) => f.name === "index.html")) throw new Error("Missing UI entry point.");
  const header = Buffer.from(
    JSON.stringify({ version, files: files.map((f) => [f.name, f.data.length]) }) + "\n",
  );
  const body = Buffer.concat([header, ...files.map((f) => f.data)]);
  const signature = Buffer.from(
    localUiKey(NodeCrypto.createHash("sha256").update(body).digest("base64")),
    "base64",
  );
  if (signature.length !== 256) throw new Error("Unexpected local UI signature.");
  NodeFS.mkdirSync(directory, { recursive: true });
  const temp = NodePath.join(directory, NodeCrypto.randomUUID() + ".tmp");
  NodeFS.writeFileSync(temp, Buffer.concat([signature, body]), { flag: "wx" });
  NodeFS.renameSync(temp, NodePath.join(directory, "current.ui"));
  NodeProcess.stdout.write("Published Raylane UI for " + version + " to " + directory + "\n");
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      version: { type: "string" },
      reset: { type: "boolean" },
      watch: { type: "boolean" },
    },
  });
  const target = resolveLocalHotVersion("client", values.version);
  const version = target.version;
  const dir = localUiDirectory(version);
  if (values.reset) {
    NodeFS.rmSync(NodePath.join(dir, "current.ui"), { force: true });
    NodeProcess.stdout.write("Restored bundled renderer for " + version + ".\n");
  } else {
    if (target.componentDir && !clientDirTrustsLocalUiKey(target.componentDir, localUiKey())) {
      throw new Error(
        `Installed Raylane Client ${version} (${target.componentDir}) was built without --local-ui and will ignore current.ui. Upgrade once with a --local-ui Client build.`,
      );
    }
    const build = () => {
      NodeChildProcess.execFileSync(NodeProcess.execPath, ["--run", "build:client"], {
        cwd: root,
        env: { ...NodeProcess.env, APP_VERSION: version },
        windowsHide: true,
        stdio: "inherit",
      });
      publish(version, dir);
    };
    if (values.watch) {
      let pending: AbortController | undefined;
      const rebuild = () => {
        try {
          build();
        } catch {
          NodeProcess.stderr.write("UI build failed. Keeping the last working snapshot.\n");
        }
      };
      NodeFS.watch(NodePath.join(root, "apps/web/src"), { recursive: true }, () => {
        pending?.abort();
        pending = new AbortController();
        Effect.runFork(Effect.delay(Effect.sync(rebuild), "350 millis"), {
          signal: pending.signal,
        });
      });
      rebuild();
    } else build();
  }
}

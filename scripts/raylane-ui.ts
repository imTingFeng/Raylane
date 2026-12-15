// @effect-diagnostics nodeBuiltinImport:off -- Local Windows build tool.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";

const root = NodePath.resolve(import.meta.dirname, "..");
export function localUiDirectory(version: string) {
  const defaultHome = NodePath.join(NodeOS.homedir(), ".cobyte");
  const home = NodeProcess.env.COBYTE_HOME || defaultHome;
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
      version: { type: "string", default: "0.1.0-local.27" },
      reset: { type: "boolean" },
      watch: { type: "boolean" },
    },
  });
  const version = values.version;
  if (!/^\d+\.\d+\.\d+-local\.\d+$/.test(version))
    throw new Error("Expected a local preview version.");
  const dir = localUiDirectory(version);
  if (values.reset) {
    NodeFS.rmSync(NodePath.join(dir, "current.ui"), { force: true });
    NodeProcess.stdout.write("Restored bundled renderer.\n");
  } else {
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
      let timer: ReturnType<typeof setTimeout>;
      const rebuild = () => {
        try {
          build();
        } catch {
          NodeProcess.stderr.write("UI build failed. Keeping the last working snapshot.\n");
        }
      };
      NodeFS.watch(NodePath.join(root, "apps/web/src"), { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(rebuild, 350);
      });
      rebuild();
    } else build();
  }
}

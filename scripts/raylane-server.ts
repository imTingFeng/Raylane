// @effect-diagnostics nodeBuiltinImport:off -- Local preview packaging and signing.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeUtil from "node:util";
import * as Esbuild from "esbuild";
import { localUiKey } from "./raylane-ui.ts";
import { resolveLocalHotVersion, serverDirTrustsLocalHotKey } from "./lib/local-hot-update.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    version: { type: "string" },
    "base-dir": { type: "string" },
    reset: { type: "boolean" },
    watch: { type: "boolean" },
  },
});
const home =
  values["base-dir"] ??
  NodeProcess.env.RAYLANE_HOME ??
  NodePath.join(NodeOS.homedir(), ".raylane", "server");
const resolved = resolveLocalHotVersion("server", values.version, { baseDir: home });
const version = resolved.version;
const dir = NodePath.resolve(home, "hot", version);
const target = NodePath.join(dir, "current.server");
const build: Esbuild.BuildOptions = {
  entryPoints: [NodePath.resolve(import.meta.dirname, "../apps/server/src/hot/logic.ts")],
  platform: "neutral",
  format: "iife",
  globalName: "RaylaneLogic",
  bundle: true,
  write: false,
};
function publish(result: Esbuild.BuildResult) {
  const code = result.outputFiles?.[0]?.text;
  if (!code || result.errors.length) throw new Error("Server module build failed.");
  const body = Buffer.from(JSON.stringify({ kind: "raylane-server-logic-v1", version, code }));
  if (body.length + 256 > 262144) throw new Error("Server module exceeds the preview limit.");
  const signature = Buffer.from(
    localUiKey(NodeCrypto.createHash("sha256").update(body).digest("base64")),
    "base64",
  );
  if (signature.length !== 256) throw new Error("Unexpected server signature.");
  NodeFS.mkdirSync(dir, { recursive: true });
  const temp = NodePath.join(dir, NodeCrypto.randomUUID() + ".tmp");
  NodeFS.writeFileSync(temp, Buffer.concat([signature, body]), { flag: "wx" });
  NodeFS.renameSync(temp, target);
  NodeProcess.stdout.write("Published local server logic to " + target + "\n");
}

if (values.reset) {
  NodeFS.rmSync(target, { force: true });
  NodeProcess.stdout.write("Reset local server logic for " + version + "\n");
} else {
  if (resolved.componentDir && !serverDirTrustsLocalHotKey(resolved.componentDir, localUiKey())) {
    throw new Error(
      `Installed Raylane Server ${version} (${resolved.componentDir}) was built without --local-hot and will ignore current.server. Upgrade once with a --local-hot Server build.`,
    );
  }
  if (values.watch) {
    const context = await Esbuild.context({
      ...build,
      plugins: [
        {
          name: "publish-server-logic",
          setup(builder) {
            builder.onEnd((result) => {
              if (!result.errors.length) publish(result);
            });
          },
        },
      ],
    });
    await context.watch();
  } else {
    publish(await Esbuild.build(build));
  }
}

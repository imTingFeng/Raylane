import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

const clientOnly = process.argv.includes("--client-only");
// The macOS launcher chooses its bundle and entry point when its module loads.
if (clientOnly) delete process.env.VITE_DEV_SERVER_URL;
const { desktopDir, resolveElectronLaunchCommand } = await import("./electron-launcher.mjs");

NodeChildProcess.execFileSync(
  process.execPath,
  [NodePath.join(desktopDir, "scripts/build-browser-secret.mjs")],
  { stdio: "inherit" },
);

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;

const entry = clientOnly ? "dist-electron-client/main.cjs" : "dist-electron/main.cjs";
const electronCommand = resolveElectronLaunchCommand([entry]);
const child = NodeChildProcess.spawn(electronCommand.electronPath, electronCommand.args, {
  stdio: "inherit",
  cwd: desktopDir,
  env: childEnv,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

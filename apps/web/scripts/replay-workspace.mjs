import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { _electron } from "playwright";

// oxlint-disable-next-line cobyte/no-global-process-runtime -- Playwright selects native process behavior before the application runtime starts.
export const windows = NodeOS.platform() === "win32";
export const host = "127.0.0.1";
export const repo = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));
export async function allocatePort() {
  const socket = NodeNet.createServer();
  socket.listen(0, host);
  await NodeEvents.once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolveClose, reject) =>
    socket.close((error) => (error ? reject(error) : resolveClose())),
  );
  return port;
}

/** Keep the shell, provider subprocesses, Git repository and both client profiles inside one temporary home. */
export async function createReplayWorkspace() {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cobyte-replay-"));
  const data = NodePath.join(home, "server");
  const project = NodePath.join(home, "Example workspace");
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(path|systemroot|windir|comspec|pathext|systemdrive|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|LANG|TERM|ProgramFiles(\(x86\))?)$/i.test(
          key,
        ),
      ),
    ),
    HOME: home,
    USERPROFILE: home,
    TEMP: home,
    TMP: home,
    APPDATA: NodePath.join(home, "Roaming"),
    LOCALAPPDATA: NodePath.join(home, "Local"),
    XDG_CONFIG_HOME: NodePath.join(home, "config"),
    XDG_DATA_HOME: NodePath.join(home, "data"),
    COBYTE_HOME: data,
    COBYTE_DISABLE_AUTO_UPDATE: "true",
    COBYTE_NO_BROWSER: "1",
    COBYTE_ENVIRONMENT_LABEL: "Isolated workspace",
    NODE_NO_WARNINGS: "1",
    NO_PROXY: "localhost,127.0.0.1,::1",
  };

  const dispose = async () => {
    // Native input methods can hold files after Electron exits. Bound retries for the
    // whole profile, since recursive rm otherwise retries at every directory level.
    const deadline = Date.now() + (windows ? 180_000 : 5_000);
    let delay = 250;
    while (true) {
      try {
        await NodeFSP.rm(home, { recursive: true });
        return;
      } catch (error) {
        if (error.code === "ENOENT" && error.path === home) return;
        if (
          Date.now() >= deadline ||
          !["EBUSY", "EPERM", "ENOTEMPTY", "EACCES"].includes(error.code)
        ) {
          throw error;
        }
        if (delay === 250) console.log("Waiting for temporary workspace files to be released.");
        await NodeTimersPromises.setTimeout(delay);
        delay = Math.min(5_000, delay * 2);
      }
    }
  };
  try {
    const userdata = NodePath.join(data, "userdata");
    await Promise.all(
      [
        project,
        userdata,
        env.APPDATA,
        env.LOCALAPPDATA,
        env.XDG_CONFIG_HOME,
        env.XDG_DATA_HOME,
      ].map((dir) => NodeFSP.mkdir(dir, { recursive: true })),
    );
    await NodeUtil.promisify(NodeChildProcess.execFile)(
      "git",
      ["init", "--quiet", "--initial-branch=main"],
      { cwd: project, env, windowsHide: true, timeout: 60_000 },
    );
    await NodeFSP.writeFile(NodePath.join(project, "cobyte-replay-fixture"), "");
    await NodeFSP.writeFile(NodePath.join(project, "README.md"), "# Example workspace\n");
    const providers = Object.fromEntries(
      ["codex", "claudeAgent", "cursor", "grok", "muse", "pi", "opencode", "antigravity"].map(
        (driver) => [driver, { driver, enabled: false }],
      ),
    );
    providers.codex.config = { binaryPath: NodePath.join(home, "no-model") };
    providers.devReplay = {
      driver: "acpRegistry",
      displayName: "Replay (dev)",
      enabled: true,
      config: {
        source: "local",
        commandPath: process.execPath,
        commandArgs: [NodePath.join(repo, "apps/server/scripts/dev-replay-agent.ts")],
      },
    };
    await NodeFSP.writeFile(
      NodePath.join(userdata, "settings.json"),
      JSON.stringify({
        defaultModelSelection: { instanceId: "devReplay", model: "showcase" },
        defaultRuntimeMode: "approval-required",
        providerInstances: providers,
      }),
    );
    return { home, data, project, env, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

export const button = (root, name) => root.getByRole("button", { name, exact: true });
// The source viewer can also expose a contenteditable textbox while a file is open.
export const editor = (root) => root.getByTestId("composer-editor").filter({ visible: true });
export async function openProject(page, project) {
  await button(page, "Add project").first().click();
  await page.getByText("Local folder", { exact: true }).first().click();
  const pathEntry = page.getByRole("combobox").first();
  await pathEntry.fill(project);
  await pathEntry.press("ControlOrMeta+Enter");
  await editor(page).waitFor();
}
export const approve = (page) =>
  page.getByRole("button", { name: /^(Approve|Allow once|Approve once|Allow)$/i }).first();
export const replay = (page) => page.getByText(/This turn is a replay/i).first();
export async function submit(root, prompt) {
  await editor(root).fill(prompt);
  await submitDraft(root);
}
export async function submitDraft(root) {
  await root
    .getByRole("button", { name: "Submit message", exact: true, disabled: false })
    .first()
    .waitFor();
  await editor(root).press("Enter");
}

export async function packagedClientExecutable(directory) {
  const names = (await NodeFSP.readdir(directory)).filter(
    (file) => file === "Raylane Client.exe" || file === "CoByte Client.exe",
  );
  NodeAssert.equal(names.length, 1, "Expected one Client application.");
  return NodePath.join(directory, names[0]);
}

export async function launchWorkspaceDesktop({ home, env, entry, relaunchMarker, packagedClient }) {
  const profile = NodePath.join(home, "electron-profile");
  await NodeFSP.mkdir(profile, { recursive: true });
  const wrapper = NodePath.join(home, "desktop-harness.cjs");
  const executablePath = packagedClient
    ? await packagedClientExecutable(NodePath.join(home, "test-client", packagedClient))
    : NodeModule.createRequire(NodePath.join(repo, "apps/desktop/package.json"))("electron");
  if (!packagedClient) {
    NodeAssert.ok(executablePath.includes("node_modules"), "Use the development Electron runtime.");
  }
  // Keep the test window out of the developer's foreground without bypassing app startup or preload.
  await NodeFSP.writeFile(
    wrapper,
    [
      'const { app } = require("electron");',
      'if (app.isPackaged) throw new Error("Use the repository Electron runtime.");',
      'app.setPath("appData", process.env.APPDATA);',
      // The test launches the next client itself. Never start an uncontrolled replacement.
      ...(relaunchMarker
        ? [
            'app.relaunch = () => require("node:fs").writeFileSync(' +
              JSON.stringify(relaunchMarker) +
              ', "requested");',
          ]
        : []),
      'app.once("will-quit", () => console.log("Electron will-quit"));',
      'app.once("quit", (_event, code) => console.log("Electron quit", code));',
      'app.on("browser-window-created", (_event, window) => {',
      "  window.show = window.showInactive = () => window.webContents.setBackgroundThrottling(false);",
      "  window.webContents.setBackgroundThrottling(false);",
      "});",
      "require(" + JSON.stringify(entry) + ");",
    ].join("\n"),
  );
  const app = await _electron.launch({
    executablePath,
    args: ["--disable-gpu", "--user-data-dir=" + profile, ...(packagedClient ? [] : [wrapper])],
    cwd: home,
    env,
    timeout: 150_000,
  });
  if (packagedClient) {
    await app.evaluate(({ app, BrowserWindow }) => {
      const hide = (window) => {
        window.hide();
        window.show = window.showInactive = () => window.webContents.setBackgroundThrottling(false);
        window.webContents.setBackgroundThrottling(false);
      };
      app.on("browser-window-created", (_event, window) => hide(window));
      for (const window of BrowserWindow.getAllWindows()) hide(window);
    });
    NodeAssert.equal(await app.evaluate(({ app }) => app.isPackaged), true);
    console.log(
      "Loaded the packaged Electron client",
      await app.evaluate(({ app }) => app.getVersion()),
    );
  }
  if (windows) {
    // Playwright waits for "close", including two unused debug pipes that a detached
    // descendant can inherit. Release our readers only after the launcher has exited.
    const launcher = app.process();
    launcher.once("exit", () => {
      for (const stream of launcher.stdio) stream?.destroy();
    });
  }
  return app;
}

export async function finishWorkspaceDesktop(app, { relaunchRequested = false } = {}) {
  // On Windows Playwright can return the command interpreter that started Electron.
  const child = app.process();
  const running = () => child.exitCode === null && child.signalCode === null;
  const deadline = new AbortController();
  try {
    await Promise.race([
      (async () => {
        if (!running()) return;
        // Chromium may keep the debugger's close promise pending while the detached
        // server is alive. An already exited launcher needs no further quit request.
        const exited = NodeEvents.once(child, "exit");
        if (!relaunchRequested) await Promise.race([app.close(), exited]);
        await exited;
      })(),
      NodeTimersPromises.setTimeout(180_000, undefined, { signal: deadline.signal }).then(() => {
        if (running()) child.kill("SIGTERM");
        throw new Error("The isolated desktop failed to complete a normal exit in three minutes.");
      }),
    ]);
  } finally {
    deadline.abort();
  }
  NodeAssert.equal(child.signalCode, null, "The desktop must exit without a forced termination.");
  NodeAssert.equal(child.exitCode, 0, "The desktop must quit cleanly.");
}

export async function createReplayHost({ home, data, project, env }, hostBuild) {
  const shutdownHook = NodePath.join(home, "standalone-shutdown.cjs");
  const runtimePath = NodePath.join(data, "userdata/server-runtime.json");

  if (windows) {
    // Windows kill bypasses Node's signal handlers and can strand a Git child mid-spawn.
    await NodeFSP.writeFile(
      shutdownHook,
      'if (process.argv[2] === "serve") process.once("disconnect", () => process.emit("SIGTERM"));',
    );
  }

  async function stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const ended = NodeEvents.once(child, "exit");
    const deadline = setTimeout(() => child.kill("SIGKILL"), 60_000);
    try {
      if (windows) child.disconnect();
      else child.kill("SIGTERM");
      const [, signal] = await ended;
      NodeAssert.notEqual(signal, "SIGKILL", "The standalone server did not finish shutdown.");
      await NodeAssert.rejects(NodeFSP.access(runtimePath), { code: "ENOENT" });
    } finally {
      clearTimeout(deadline);
    }
  }

  async function start(port, { serverNode, bin } = hostBuild) {
    const service = NodeChildProcess.spawn(
      serverNode,
      [
        ...(windows ? ["--require", shutdownHook] : []),
        bin,
        "serve",
        project,
        "--port",
        String(port),
        "--base-dir",
        data,
        "--no-browser",
      ],
      {
        env,
        cwd: project,
        windowsHide: true,
        stdio: windows ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
      },
    );
    service.stdout.resume();
    service.stderr.resume();
    try {
      await NodeEvents.once(service, "spawn");
      console.log("Started standalone server", service.pid);
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline && service.exitCode === null) {
        const text = await NodeFSP.readFile(runtimePath, "utf8").catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return null;
        });
        const current = text ? JSON.parse(text) : null;
        if (current?.pid === service.pid) {
          NodeAssert.equal(current.host, host);
          NodeAssert.equal(current.origin, "http://" + host + ":" + port);
          const origin = current.origin;
          const response = await fetch(origin + "/.well-known/cobyte/environment");
          NodeAssert.ok(response.ok);
          const descriptor = await response.json();
          NodeAssert.ok(descriptor.environmentId);
          NodeAssert.equal(descriptor.runtimeMode, "standalone");
          const incompatible = await fetch(origin + "/ws?orchestrationProtocol=0");
          NodeAssert.equal(incompatible.status, 426);
          const mismatch = await incompatible.json();
          NodeAssert.equal(mismatch.code, "orchestration_protocol_incompatible");
          NodeAssert.equal(
            mismatch.orchestrationProtocolVersion,
            descriptor.orchestrationProtocolVersion,
          );
          console.log("Host", descriptor.serverVersion, "rejected an incompatible protocol.");
          const root = await fetch(origin);
          NodeAssert.equal(root.status, 200);
          NodeAssert.match(await root.text(), /CoByte API server/);
          for (const path of ["/index.html", "/remote/"]) {
            const client = await fetch(origin + path);
            NodeAssert.equal(client.status, 404, path);
            await client.body?.cancel();
          }
          return { service, origin, descriptor };
        }
        await NodeTimersPromises.setTimeout(125);
      }
      const status = service.exitCode === null ? "timed out" : "exit " + service.exitCode;
      throw new Error(
        "The isolated server did not publish its runtime descriptor (" + status + ").",
      );
    } catch (error) {
      await stop(service);
      throw error;
    }
  }

  async function issue(origin, { serverNode, bin } = hostBuild) {
    const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
      serverNode,
      [bin, "auth", "pairing", "create", "--json", "--base-url", origin, "--base-dir", data],
      { cwd: project, env, windowsHide: true, timeout: 90_000 },
    );
    return JSON.parse(stdout);
  }

  return { start, stop, issue, runtimePath };
}

export async function checkModelAndQuestion(page, onPending) {
  const picker = page.locator('[data-chat-provider-model-picker="true"]:visible').first();
  await picker.click();
  const question = page.getByRole("option", { name: /\bQuestion\b/i });
  await question.click();
  // The docked picker stays open so the user can adjust model settings.
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "hidden" });
  console.log("Selected the question scenario from the model picker.");
  await submit(page, "Ask which implementation to use.");
  const choice = page
    .locator("[data-chat-composer-overlay]")
    .getByRole("button", { name: /Strict schemas/ })
    .first();
  await choice.waitFor();
  if (onPending) await onPending();
  await page.reload({ waitUntil: "domcontentloaded" });
  await choice.click();
  const reply = page.getByText("plan questions fixture complete", { exact: false }).first();
  await reply.waitFor();
  const pending = page.locator("[data-pending-user-input-toggle]");
  await pending.waitFor({ state: "hidden" });
  await button(page, "Stop generation").first().waitFor({ state: "hidden" });
  // The selected option stays visible in the transcript as an expandable answer.
  const answer = page.getByRole("button", { name: /UI flexibility\?: Strict schemas/ });
  await answer.waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await reply.waitFor();
  await answer.waitFor();
  NodeAssert.equal(await pending.count(), 0);
  await editor(page).fill("Continue after the decision.");
  await page
    .getByRole("button", { name: "Submit message", exact: true, disabled: false })
    .first()
    .waitFor();
  console.log(
    "Answered the provider question after a reload and completed the selected model's turn.",
  );
}

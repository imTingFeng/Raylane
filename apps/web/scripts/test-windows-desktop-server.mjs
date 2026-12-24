// Exercise the Windows desktop with its real local server. Use a separate home for every run.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import {
  allocatePort,
  approve,
  button,
  createReplayWorkspace,
  editor,
  finishWorkspaceDesktop,
  host,
  launchWorkspaceDesktop,
  openProject,
  replay,
  repo,
  submit,
  windows,
} from "./replay-workspace.mjs";

NodeAssert.ok(windows, "The local background switch is available on Windows.");
const { home, data, project, env, dispose } = await createReplayWorkspace();
const user = NodePath.join(data, "userdata");
const entry = NodePath.join(repo, "apps/desktop/dist-electron/main.cjs");
const settingsPath = NodePath.join(user, "desktop-settings.json");
const recordPath = NodePath.join(user, "server-runtime.json");
const handoff = "Keep this task pending while the owning desktop exits.";

async function readJson(path) {
  try {
    return JSON.parse(await NodeFSP.readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function isRunning(pid) {
  NodeAssert.ok(Number.isSafeInteger(pid) && pid > 0);
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function until(check, message, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return;
    await NodeTimersPromises.setTimeout(200);
  } while (Date.now() < deadline);
  throw new Error(message);
}

async function waitForStop(server) {
  await until(
    async () => !isRunning(server.pid) && !(await readJson(recordPath)),
    "The owned server did not release its PID and runtime record.",
  );
}

async function verifyHost(server, mode) {
  NodeAssert.equal(server?.runtimeMode, "desktop-managed");
  NodeAssert.equal(server.desktopBackground === true, mode === "background");
  NodeAssert.ok(server.ownerId && server.environmentId && isRunning(server.pid));
  const origin = "http://" + host + ":" + server.port;
  const response = await fetch(origin + "/.well-known/raylane/environment", {
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  NodeAssert.equal(response.status, 200);
  const descriptor = await response.json();
  NodeAssert.equal(descriptor.environmentId, server.environmentId);
  NodeAssert.equal(descriptor.runtimeMode, "desktop-managed");
}

async function changeHosting(page, mode) {
  await button(page, "Connect environment").click();
  await page.getByText("Open Environments", { exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Keep server running on exit" });
  await toggle.waitFor();
  console.log("Opened the background setting from the session directory.");
  NodeAssert.equal(await toggle.getAttribute("aria-checked"), String(mode === "background"));
  await toggle.click();
  await page.getByText(/Running agents and terminals will stop/).waitFor();
  await button(page, "Restart and apply").click();
  console.log("Confirmed the restart from", mode, "mode.");
}

async function checkDraftProject(page) {
  await openProject(page, project);
  const other = NodePath.join(home, "Selected Project");
  await NodeFSP.mkdir(other);
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox").filter({ visible: true }).first();
  await input.fill("Add project");
  await page.getByText("Add project", { exact: true }).filter({ visible: true }).first().click();
  await page.getByText("Local folder", { exact: true }).first().click();
  await input.fill(other);
  await input.press("Control+Enter");
  const header = page.locator("[data-v2-session-header]:visible").first();
  await header.filter({ hasText: /Selected Project/i }).waitFor();
  const prompt = "Keep this draft while switching the target folder.";
  await editor(page).fill(prompt);
  await header.getByLabel("Switch target project").click();
  await page
    .getByRole("option", { name: /Example workspace/i })
    .first()
    .click();
  await header.filter({ hasText: /Example workspace/i }).waitFor();
  NodeAssert.equal((await editor(page).innerText()).trim(), prompt);
  console.log("Switched the draft project from the header without losing the prompt.");
  await submit(page, "Review the first project.");
  await approve(page).click();
  await replay(page).waitFor();
  await button(page, "Stop generation").first().waitFor({ state: "hidden" });
  const directory = page.locator('[data-v2-panel-kind="session-directory"]:visible').first();
  const filter = button(directory, "Filter by project");
  await filter.click();
  await page.getByRole("menuitemcheckbox", { name: /Selected Project/i }).click();
  await page.keyboard.press("Escape");
  const firstProject = directory
    .getByRole("button", { name: /^New session in .*Example workspace/i })
    .first();
  await firstProject.waitFor({ state: "hidden" });
  await editor(page).focus();
  await page.keyboard.press("Control+Shift+n");
  await header.filter({ hasText: /Selected Project/i }).waitFor();
  await header.getByLabel("Switch target project").click();
  await page
    .getByRole("option", { name: /Selected Project/i })
    .first()
    .waitFor();
  NodeAssert.equal(await page.getByRole("option", { name: /Example workspace/i }).count(), 0);
  await page.keyboard.press("Escape");
  await filter.click();
  await page.getByRole("menuitemcheckbox", { name: "All projects" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("menuitemcheckbox", { name: "All projects" }).waitFor({ state: "hidden" });
  await firstProject.waitFor();
  console.log(
    "The desktop shortcut and draft picker respected the filter and All projects restored the list.",
  );
}

async function runClient(mode, exercise, restart) {
  const relaunchMarker = NodePath.join(home, mode + "-" + restart + "-relaunch");
  const app = await launchWorkspaceDesktop({
    home,
    entry,
    relaunchMarker,
    env: {
      ...env,
      RAYLANE_DESKTOP_APP_USER_MODEL_ID: "Raylane.Integration." + process.pid,
      RAYLANE_PORT: String(await allocatePort()),
    },
  });
  let requested = false;
  let page;
  const errors = [];
  const desktopPid = await app.evaluate(() => process.pid);
  console.log("Started isolated desktop", desktopPid, "launcher", app.process().pid);
  try {
    page = await app.firstWindow({ timeout: 150_000 });
    page.setDefaultTimeout(120_000);
    page.on("pageerror", (error) => errors.push(error.name));
    await page.waitForURL((url) => url.protocol === "raylane:" && url.host === "app");
    const userPath = await app.evaluate(({ app }) => app.getPath("userData"));
    NodeAssert.ok(userPath.toLowerCase().startsWith(home.toLowerCase() + NodePath.sep));
    NodeAssert.equal(await page.evaluate(() => window.desktopBridge.getLocalServerMode()), mode);
    await until(
      async () => Boolean(await readJson(recordPath)),
      "The desktop did not publish a server runtime record.",
      120_000,
    );
    const server = await readJson(recordPath);
    await verifyHost(server, mode);
    console.log("Verified", mode, "server", server.pid);
    const result = await exercise(page, server);
    if (restart === "hosting") {
      await changeHosting(page, mode);
      requested = true;
    } else if (restart === "exposure") {
      // Exercise the actual relaunch path without enabling an external endpoint.
      try {
        await page.evaluate(() =>
          window.desktopBridge.setTailscaleServeEnabled({ enabled: false, port: 8443 }),
        );
      } catch (error) {
        // Electron can close the renderer before the IPC reply. The main process must
        // still exit cleanly and produce the relaunch marker checked below.
        if (
          !page.isClosed() ||
          !error.message.includes("Target page, context or browser has been closed")
        ) {
          throw error;
        }
      }
      requested = true;
    }
    NodeAssert.deepEqual(errors, []);
    return { server, result };
  } catch (error) {
    if (page && !page.isClosed()) {
      const actions = await page
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons
            .map((n) => n.getAttribute("aria-label") || n.textContent)
            .filter(Boolean)
            .map((v) => v.slice(0, 45))
            .slice(0, 28),
        )
        .catch(() => []);
      console.error("Visible controls", actions);
    }
    throw error;
  } finally {
    await finishWorkspaceDesktop(app, { relaunchRequested: requested });
    await until(() => !isRunning(desktopPid), "The Electron main process did not exit.");
    if (requested) {
      NodeAssert.equal(await NodeFSP.readFile(relaunchMarker, "utf8"), "requested");
      NodeAssert.equal(
        (await readJson(settingsPath))?.keepAliveOnClientExit === true,
        restart === "exposure" || mode === "foreground",
      );
    }
  }
}

async function checkLifecycle() {
  await NodeFSP.writeFile(
    NodePath.join(user, "client-settings.json"),
    JSON.stringify({
      language: "en",
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  const waitForProject = (page) => button(page, "Add project").first().waitFor();
  const initial = await runClient("foreground", waitForProject);
  await waitForStop(initial.server);
  NodeAssert.ok(!(await readJson(settingsPath))?.keepAliveOnClientExit);
  console.log("Default quit stopped the server and released its record.");
  const enabled = await runClient("foreground", checkDraftProject, "hosting");
  await waitForStop(enabled.server);
  console.log(
    "Enabled background hosting through Settings, confirmed restart and stopped the previous server.",
  );

  const changed = await runClient(
    "background",
    async (page) => {
      const exposure = await page.evaluate(() => window.desktopBridge.getServerExposureState());
      NodeAssert.equal(exposure.tailscaleServeEnabled, false);
      NodeAssert.equal(exposure.tailscaleServePort, 443);
    },
    "exposure",
  );
  await waitForStop(changed.server);
  console.log("Changing exposure settings stopped the previous background server.");
  const first = await runClient("background", async (page, server) => {
    NodeAssert.notEqual(server.pid, changed.server.pid);
    NodeAssert.notEqual(server.ownerId, changed.server.ownerId);
    NodeAssert.equal(server.environmentId, changed.server.environmentId);
    const exposure = await page.evaluate(() => window.desktopBridge.getServerExposureState());
    NodeAssert.equal(exposure.tailscaleServeEnabled, false);
    NodeAssert.equal(exposure.tailscaleServePort, 8443);
    console.log("Exposure settings restarted the background server in the same environment.");
    await page
      .getByRole("button", { name: /^New session in .*Example workspace/i })
      .first()
      .click();
    await submit(page, handoff);
    await approve(page).waitFor();
    console.log("Quitting with a pending approval on the background server.");
    const route = new URL(page.url()).hash.slice(1).split("?")[0];
    const id = route.split("/").at(-1);
    NodeAssert.match(id, /^[\w-]+$/);
    return id;
  });
  console.log("The desktop launcher exited normally with the approval pending.");
  const still = await readJson(recordPath);
  await verifyHost(still, "background");
  NodeAssert.equal(still.pid, first.server.pid);
  NodeAssert.equal(still.ownerId, first.server.ownerId);
  console.log("The Windows server survived normal client exit with approval pending.");

  const second = await runClient(
    "background",
    async (page, server) => {
      NodeAssert.equal(server.pid, first.server.pid);
      NodeAssert.equal(server.ownerId, first.server.ownerId);
      NodeAssert.equal(server.environmentId, first.server.environmentId);
      const thread = page.locator('[data-v2-session-row$="' + first.result + '"]');
      await thread.getByRole("button").first().click();
      await page.getByText(handoff, { exact: true }).first().waitFor();
      await approve(page).click();
      await replay(page).waitFor();
      await button(page, "Stop generation").first().waitFor({ state: "hidden" });
      NodeAssert.equal(await page.getByText(handoff, { exact: true }).count(), 1);
      NodeAssert.equal(await page.getByText(/This turn is a replay/i).count(), 1);
      console.log("The new client reattached and completed the pending turn exactly once.");
    },
    "hosting",
  );
  await waitForStop(second.server);
  console.log("Disabled background hosting through Settings and released the owned server.");
}

try {
  await checkLifecycle();
} catch (error) {
  console.error("Desktop hosting check failed", error.message.split("\n").slice(0, 4).join(" "));
  throw error;
} finally {
  // Only the private test home can supply a shutdown target. Never terminate a process by PID.
  const last = await readJson(recordPath);
  if (last?.runtimeMode === "desktop-managed" && last.ownerId && isRunning(last.pid)) {
    const dir = NodePath.join(data, "runtime");
    await NodeFSP.mkdir(dir, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(dir, "desktop-shutdown-" + last.pid), String(Date.now()));
    await waitForStop(last);
  }
  if (!last || !isRunning(last.pid)) await dispose();
}

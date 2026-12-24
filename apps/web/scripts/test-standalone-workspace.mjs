// Run against separate build outputs with an isolated account and a local replay provider.
import * as NodeAssert from "node:assert/strict";
import * as NodeBuffer from "node:buffer";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import { chromium } from "playwright";
import { preview } from "vite-plus";

import {
  allocatePort,
  approve,
  button,
  createReplayWorkspace,
  createReplayHost,
  checkModelAndQuestion,
  editor,
  finishWorkspaceDesktop,
  host,
  launchWorkspaceDesktop,
  openProject,
  replay,
  repo,
  submit,
  submitDraft,
} from "./replay-workspace.mjs";

const { values: targets } = NodeUtil.parseArgs({
  options: {
    desktop: { type: "boolean" },
    combined: { type: "boolean" },
    "server-dir": { type: "string" },
    "initial-server-dir": { type: "string" },
    "web-dir": { type: "string" },
    "initial-web-dir": { type: "string" },
    "desktop-dir": { type: "string" },
    "initial-desktop-dir": { type: "string" },
  },
});
const webDir = NodePath.resolve(targets["web-dir"] ?? NodePath.join(repo, "apps/web/dist-client"));
if (targets["initial-web-dir"] && !targets["web-dir"]) {
  throw new Error("The Web upgrade test needs both --initial-web-dir and --web-dir.");
}

function serveWeb(directory, port) {
  return preview({
    configFile: false,
    root: NodePath.dirname(directory),
    logLevel: "error",
    build: { outDir: NodePath.basename(directory) },
    preview: { host, port, strictPort: true },
  });
}

async function webVersion(origin) {
  const response = await fetch(new URL("/raylane-client.json", origin));
  NodeAssert.ok(response.ok);
  const { version } = await response.json();
  NodeAssert.ok(version);
  return version;
}

function serverPaths(directory) {
  return directory
    ? {
        serverNode: NodePath.resolve(directory, "runtime/node.exe"),
        bin: NodePath.resolve(directory, "server/bin.mjs"),
      }
    : { serverNode: process.execPath, bin: NodePath.join(repo, "apps/server/dist-server/bin.mjs") };
}
const hostBuild = serverPaths(targets["server-dir"]);
if (targets["initial-desktop-dir"] && !targets["desktop-dir"]) {
  throw new Error("The desktop upgrade test needs both --initial-desktop-dir and --desktop-dir.");
}
const initialBuild = targets["initial-server-dir"]
  ? serverPaths(targets["initial-server-dir"])
  : hostBuild;
const { home, data, project, env, dispose } = await createReplayWorkspace();
const { start, stop, issue, runtimePath } = await createReplayHost(
  { home, data, project, env },
  hostBuild,
);

async function pair(page, issued, { interruptDiscoveryAt } = {}) {
  await button(page, "Add pairing link").click();
  const dialog = page.getByRole("dialog", { name: "Add Environment" });
  await dialog.getByLabel("Host", { exact: true }).fill(issued.pairUrl);
  NodeAssert.ok(
    (await dialog.getByLabel("Pairing code", { exact: true }).inputValue()) === issued.credential,
    "The pairing URL should populate the pairing code.",
  );
  const submitPairing = button(dialog, "Add environment");
  const failure = dialog.locator("p.text-destructive").first();
  if (interruptDiscoveryAt) {
    const descriptor = new URL("/.well-known/raylane/environment", interruptDiscoveryAt);
    // Only the first metadata request fails. The normal retry must redeem the original code.
    await page.route(descriptor.href, (route) => route.abort("connectionfailed"), { times: 1 });
    await submitPairing.click();
    await failure.waitFor();
    NodeAssert.ok(
      (await dialog.getByLabel("Pairing code", { exact: true }).inputValue()) === issued.credential,
      "An unreachable server should leave the unspent code available to retry.",
    );
    console.log("A failed discovery stayed visible and kept the unspent pairing code.");
  }
  await submitPairing.click();
  const outcome = await Promise.race([
    dialog.waitFor({ state: "hidden", timeout: 120_000 }).then(() => "paired"),
    failure.waitFor({ timeout: 120_000 }).then(() => "failed"),
  ]);
  if (outcome === "failed") {
    const reason = (await failure.innerText())
      .replaceAll(issued.pairUrl, "[pairing link]")
      .replaceAll(issued.credential, "[pairing code]");
    throw new Error("The desktop or Web client rejected the pairing request. " + reason);
  }
}
async function checkDevelopmentTools(page) {
  const terminal = page.locator('[data-v2-panel-kind="terminal"]');
  const shortcuts = page.locator('[data-raylane-quick-commands-bar="expanded"]');
  const toggle = button(shortcuts, "Terminal");
  await toggle.click();
  await terminal.waitFor({ state: "visible" });
  const input = terminal.locator("[data-workspace-focus-default]").first();
  await input.waitFor({ state: "attached" });
  await terminal
    .locator('[data-workspace-focus-default][aria-busy="false"]')
    .waitFor({ state: "attached" });
  console.log("Opened the host terminal in this thread.");
  await input.focus();
  const outputFile = NodePath.join(project, "terminal-check.txt");
  const line =
    "node -e \"const fs=require('node:fs');if(fs.existsSync('raylane-replay-fixture'))fs.writeFileSync('terminal-check.txt','verified')\"";
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
  const deadline = Date.now() + 60_000;
  let output;
  while (Date.now() < deadline) {
    output = await NodeFSP.readFile(outputFile, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (output === "verified") break;
    await NodeTimersPromises.setTimeout(200);
  }
  NodeAssert.equal(
    output,
    "verified",
    "Terminal input must reach the isolated project on the host.",
  );
  console.log("Verified the shell working directory and created the check file.");
  await toggle.click();
  await terminal.waitFor({ state: "hidden" });
  await toggle.click();
  await input.waitFor({ state: "attached" });
  await toggle.click();
  await terminal.waitFor({ state: "hidden" });
  console.log("Wrote a file from the terminal and toggled the dock without losing the shell.");
  await button(shortcuts, "Diff").click();
  const diff = page.locator('[data-v2-panel-kind="diff"]');
  await diff.waitFor();
  await diff.getByText("terminal-check.txt", { exact: true }).first().waitFor({ timeout: 180_000 });
  console.log("Inspected the terminal change in the same project's diff.");
  await diff.locator("[data-title]").filter({ hasText: "terminal-check.txt" }).first().click();
  const files = page.locator('[data-v2-panel-kind="files"]');
  await files.waitFor();
  await files.getByText("verified", { exact: true }).first().waitFor();
  await button(shortcuts, "Diff").click();
  await diff.waitFor({ state: "hidden" });
  await files.waitFor();
  console.log("Opened the matching file from the diff and closed only the diff.");
}

function sessionRow(page, route) {
  const id = route.split("/").at(-1);
  NodeAssert.match(id, /^[\w-]+$/);
  return page.locator(`[data-v2-session-row$="${id}"]`);
}

async function checkNarrowDirectory(page, route) {
  const original = page.viewportSize();
  const trigger = page.locator("[data-v2-arc-drawer-trigger]");
  const opened = page.locator('[data-v2-arc-drawer][data-open="true"]');
  try {
    await page.setViewportSize({ width: 412, height: 915 });
    await trigger.waitFor();
    NodeAssert.equal(await trigger.getAttribute("aria-expanded"), "false");
    NodeAssert.ok((await trigger.boundingBox()).width >= 36);
    await trigger.click();
    await opened.waitFor();
    await sessionRow(page, route).getByRole("button").first().click();
    await opened.waitFor({ state: "detached" });
    await page.keyboard.press("ControlOrMeta+b");
    await opened.waitFor();
    await button(opened, "Close drawer").click();
    await opened.waitFor({ state: "detached" });
    // Losing focus to the drawer can collapse the existing mobile composer.
    const expand = button(page, "Expand composer");
    await expand.or(editor(page)).first().waitFor();
    if (await expand.isVisible()) await expand.click();
    await editor(page).waitFor();
    NodeAssert.equal(new URL(page.url()).pathname, route);
  } finally {
    await page.setViewportSize(original);
  }
  await trigger.waitFor({ state: "detached" });
  await sessionRow(page, route).waitFor();
  console.log("Switched sessions through the narrow drawer and restored the wide directory.");
}

async function checkSessionRename(page, route) {
  const row = sessionRow(page, route);
  const input = page.getByRole("textbox", { name: "Rename session" });
  await row.getByRole("button").first().press("F2");
  await input.fill("Check the project");
  await input.press("Enter");
  await button(page, "Thread actions for Check the project").click();
  await page.getByRole("menuitem", { name: "Rename thread", exact: true }).click();
  const title = "检查会话恢复";
  await input.fill(title);
  await input.press("Tab");
  await button(row, title).waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(page, `Thread actions for ${title}`).waitFor();
  await button(row, title).waitFor();
  console.log("Renamed from the directory and header and restored the shared title after reload.");
}

async function restoreChildContext(page, prompt) {
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(prompt + " @README");
  await page.locator('[data-composer-item-id="path:file:README.md"]').click();
  const mention = editor(page)
    .locator("[data-composer-mention-chip]")
    .filter({ hasText: "README.md" });
  await mention.waitFor();
  console.log("Completed a project file mention against the host checkout.");

  const name = "child-note.txt";
  const proof = "ChildUploadVerified";
  const form = page.locator("form[data-chat-composer-form]").filter({ has: editor(page) });
  const [upload] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.startsWith("/api/attachments/upload/"),
    ),
    form.locator('input[type="file"]').setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: NodeBuffer.Buffer.from(proof),
    }),
  ]);
  NodeAssert.ok(upload.ok(), "The host must accept the child's text attachment.");
  await upload.finished();
  const fileSelector = `[aria-label^="File attachment, ${name},"]`;
  const fileChip = editor(page).locator(fileSelector);
  const attachmentSource = form
    .locator('[data-v2-source-shelf] [data-kind="file"]')
    .filter({ hasText: name });
  await fileChip.waitFor();
  await attachmentSource.locator('[data-count="1"]').waitFor();
  await page
    .getByRole("button", { name: "Submit message", exact: true, disabled: false })
    .first()
    .waitFor();
  console.log("Uploaded a text attachment with the child draft.");
  await page.reload({ waitUntil: "domcontentloaded" });
  await mention.waitFor();
  await editor(page).locator("[data-composer-citation-chip]").waitFor();
  NodeAssert.ok((await editor(page).innerText()).includes(prompt));
  await attachmentSource.locator('[data-count="1"]').waitFor();
  await fileChip.click();
  const previewDialog = page.getByRole("dialog", { name, exact: true });
  await previewDialog.getByText(proof, { exact: false }).first().waitFor();
  await button(previewDialog, "Close").click();
  await previewDialog.waitFor({ state: "hidden" });
  NodeAssert.equal(await fileChip.count(), 1);
  NodeAssert.equal(await attachmentSource.locator('[data-count="1"]').count(), 1);
  console.log("Reopened the host attachment after reload with the citation and mention intact.");
  return { fileSelector, fileChip, attachmentSource };
}

async function checkSubtask(page, parentURL) {
  await replay(page).click({ clickCount: 3 });
  await button(page, "Split selection into subtask").click();
  const rootPath = new URL(parentURL).pathname;
  await page.waitForURL(
    (url) => url.pathname !== rootPath && url.pathname !== "/" && !url.pathname.includes("/draft/"),
  );
  const childPath = new URL(page.url()).pathname;
  const parent = page.getByRole("button", { name: /^Navigate to parent session / });
  await parent.waitFor();
  const citation = editor(page).locator("[data-composer-citation-chip]");
  await citation.waitFor();
  NodeAssert.equal(await citation.count(), 1);
  NodeAssert.equal(await approve(page).count(), 0);
  NodeAssert.equal(await button(page, "Stop generation").count(), 0);
  console.log("Split selected text into a child with a citation and no automatic turn.");

  const prompt = "Review this excerpt in the child only.";
  const { fileSelector, fileChip, attachmentSource } = await restoreChildContext(page, prompt);
  await submitDraft(page);
  await approve(page).waitFor();
  await page
    .getByRole("button", { name: /^(Decline|Deny|Reject)$/ })
    .first()
    .click();
  await approve(page).waitFor({ state: "hidden" });
  await button(page, "Stop generation").first().waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await parent.waitFor();
  await page.getByText(prompt, { exact: false }).first().waitFor();
  await page.locator(fileSelector).filter({ visible: true }).waitFor();
  NodeAssert.equal(await fileChip.count(), 0);
  NodeAssert.equal(await attachmentSource.count(), 0);
  NodeAssert.equal(new URL(page.url()).pathname, childPath);
  NodeAssert.equal(await approve(page).count(), 0);
  await parent.click();
  await page.waitForURL(parentURL);
  await replay(page).waitFor();
  NodeAssert.equal(
    await editor(page)
      .locator("[data-composer-citation-chip], [data-composer-mention-chip]")
      .count(),
    0,
  );
  NodeAssert.equal(await fileChip.count(), 0);
  NodeAssert.equal(await attachmentSource.count(), 0);
  console.log("Declined a child approval, refreshed and navigated back to the original parent.");
}

async function exercise(page, reloadForApproval) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  const missing = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (response.status() === 404 && url.pathname.startsWith("/api/orchestration/threads/")) {
      if (missing.length === 0) {
        console.error("Missing thread snapshot at", new URL(page.url()).pathname, url.pathname);
      }
      missing.push(url.pathname);
    }
  });
  await openProject(page, project);
  console.log("Created project on the standalone server.");
  await submit(page, "Review the example and report the result.");
  console.log("Submitted the initial message.");
  await page.waitForURL((url) => !url.pathname.includes("/draft/") && url.pathname !== "/", {
    timeout: 90_000,
  });
  const parentURL = page.url();
  await approve(page).waitFor({ timeout: 60_000 });
  await reloadForApproval();
  await approve(page).waitFor();
  NodeAssert.equal(page.url(), parentURL);
  await approve(page).click();
  await replay(page).waitFor();
  await checkSessionRename(page, new URL(parentURL).pathname);
  await checkNarrowDirectory(page, new URL(parentURL).pathname);
  await replay(page).waitFor();
  NodeAssert.equal(page.url(), parentURL);
  console.log("Restored the pending approval and completed the first conversation.");
  await checkSubtask(page, parentURL);
  await button(page, "Open side chat").first().click();
  const side = page.locator("[data-side-chat-pane]").first();
  await side.waitFor();
  const sidePrompt = "Check the change in this side conversation.";
  await submit(side, sidePrompt);
  await button(side, "Stop generation").first().waitFor();
  await side.getByText(sidePrompt, { exact: true }).first().waitFor();
  console.log("Sent a prompt in the side conversation.");
  await approve(side).click({ timeout: 120_000 });
  await replay(side).waitFor();
  await button(side, "Add to chat").click();
  await button(side, "Close side chat").click();
  await side.waitFor({ state: "hidden" });
  NodeAssert.equal(page.url(), parentURL);
  console.log("Completed a side conversation and returned it to the parent.");
  await editor(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("Continue with the side conversation as context.");
  await submitDraft(page);
  await approve(page).waitFor();
  await button(page, "Stop generation").first().click();
  await approve(page).waitFor({ state: "hidden" });
  await button(page, "Stopping").first().waitFor({ state: "hidden" });
  await button(page, "Stop generation").first().waitFor({ state: "hidden" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByText("Continue with the side conversation as context.", { exact: false })
    .first()
    .waitFor();
  await editor(page).waitFor();
  NodeAssert.equal(await approve(page).count(), 0);
  console.log(
    "Stopped the next turn during approval and restored its conversation without a stale request.",
  );
  NodeAssert.deepEqual(missing, []);
  NodeAssert.deepEqual(errors, []);
}

async function checkDesktop(backend, webPage) {
  const clientHome = NodePath.join(home, "desktop-home");
  const stateDir = NodePath.join(clientHome, "client");
  const appData = NodePath.join(home, "desktop-roaming");
  await Promise.all([stateDir, appData].map((dir) => NodeFSP.mkdir(dir, { recursive: true })));
  // Desktop reads the OS locale over IPC. Match the Web test's accessible names on every host.
  await NodeFSP.writeFile(
    NodePath.join(stateDir, "client-settings.json"),
    JSON.stringify({ language: "en" }),
  );
  const entry = NodePath.join(repo, "apps/desktop/dist-electron-client/main.cjs");
  const unpacked = targets["desktop-dir"];
  if (unpacked) {
    for (const [name, directory] of [
      ["current", unpacked],
      ["initial", targets["initial-desktop-dir"]],
    ]) {
      if (!directory) continue;
      await NodeFSP.access(NodePath.join(directory, "resources/app.asar"));
      await NodeAssert.rejects(NodeFSP.access(NodePath.join(directory, "resources/server.asar")), {
        code: "ENOENT",
      });
      await NodeFSP.cp(directory, NodePath.join(home, "test-client", name), { recursive: true });
    }
  } else {
    for (const hostArtifact of [
      "backend/DesktopBackendRecoveryWorker.cjs",
      "serverCompileCache.cjs",
    ]) {
      await NodeAssert.rejects(
        NodeFSP.access(NodePath.join(NodePath.dirname(entry), hostArtifact)),
        {
          code: "ENOENT",
        },
      );
    }
  }
  const launch = (relaunch) =>
    launchWorkspaceDesktop({
      home,
      entry,
      packagedClient: !unpacked
        ? undefined
        : !relaunch && targets["initial-desktop-dir"]
          ? "initial"
          : "current",
      // Starting from a development shell must still load the client build on its own protocol.
      env: {
        ...env,
        APPDATA: appData,
        RAYLANE_HOME: clientHome,
        RAYLANE_DESKTOP_CLIENT_ONLY: "false",
        VITE_DEV_SERVER_URL: "http://127.0.0.1:1",
        RAYLANE_PORT: "not-a-port",
      },
    });
  const handoff = "Review this once after restarting the desktop client.";
  const route = new URL(webPage.url()).pathname;
  await submit(webPage, handoff);
  await approve(webPage).waitFor();
  await webPage
    .locator('[data-v2-panel-kind="files"]')
    .getByText("verified", { exact: true })
    .first()
    .waitFor();
  NodeAssert.equal(
    await NodeFSP.readFile(NodePath.join(project, "terminal-check.txt"), "utf8"),
    "verified",
  );
  console.log("Submitted the handoff from Web while keeping the source viewer open.");
  const session = { backend, clientHome, stateDir, launch, route, handoff };
  if (targets.combined) {
    await checkLocalDiscovery(session);
    await approve(webPage).waitFor();
  }
  const firstVersion = await exerciseDesktopSession(session, false);
  await approve(webPage).waitFor();
  const catalog = JSON.parse(
    await NodeFSP.readFile(NodePath.join(stateDir, "connection-catalog.json"), "utf8"),
  );
  NodeAssert.equal(typeof catalog.encryptedCatalog, "string");
  NodeAssert.ok(catalog.encryptedCatalog.length > 0);
  const secondVersion = await exerciseDesktopSession(session, true);
  if (targets["initial-desktop-dir"]) {
    NodeAssert.notEqual(firstVersion, secondVersion);
    console.log(
      "Reopened the pending turn across client versions",
      firstVersion,
      "and",
      secondVersion,
    );
  }
  await approve(webPage).waitFor({ state: "hidden" });
  await button(webPage, "Stop generation").first().waitFor({ state: "hidden" });
  await webPage.reload({ waitUntil: "domcontentloaded" });
  const resumed = webPage.getByText(handoff, { exact: true });
  await resumed.first().waitFor();
  NodeAssert.equal(await resumed.count(), 1);
  NodeAssert.equal(await approve(webPage).count(), 0);
  console.log("Web confirmed that the desktop resolved the pending turn exactly once.");
}

async function openHandoff(page, route, handoff) {
  const thread = sessionRow(page, route);
  await thread.getByRole("button").first().click();
  await page.getByText(handoff, { exact: true }).first().waitFor();
  await approve(page).waitFor();
  // Electron keeps the workspace route in the hash, Web uses browser history.
  NodeAssert.equal(new URL(page.url()).hash.slice(1).split("?")[0], route);
}

// The combined desktop should discover the host but still require a real pairing.
async function checkLocalDiscovery({ backend, route, handoff }) {
  await NodeFSP.writeFile(
    NodePath.join(data, "userdata", "client-settings.json"),
    JSON.stringify({ language: "en", onboardingCompletedAt: "2026-01-01T00:00:00.000Z" }),
  );
  const app = await launchWorkspaceDesktop({
    home,
    env: { ...env, RAYLANE_PORT: String(await allocatePort()) },
    entry: NodePath.join(repo, "apps/desktop/dist-electron/main.cjs"),
  });
  const errors = [];
  try {
    const page = await app.firstWindow({ timeout: 150_000 });
    page.setDefaultTimeout(120_000);
    page.on("pageerror", (error) => errors.push(error.name));
    await page.waitForURL((url) => url.protocol === "raylane:" && url.host === "app");
    const local = await page.evaluate(() => ({
      mode: window.desktopBridge.getLocalServerMode(),
      enabled: window.desktopBridge.getLocalEnvironmentEnabled(),
      bootstraps: window.desktopBridge.getLocalEnvironmentBootstraps().length,
    }));
    NodeAssert.deepEqual(local, { mode: "standalone", enabled: false, bootstraps: 0 });
    await button(page, "Add pairing link").waitFor();
    await pair(page, await issue(backend.origin));
    await openHandoff(page, route, handoff);
    await button(page, "Connect environment").click();
    await page.getByText("Open Environments", { exact: true }).click();
    await page.getByText(/A separate server is running on this computer/).waitFor();
    NodeAssert.equal(
      await page.getByRole("switch", { name: "Keep server running on exit" }).count(),
      0,
    );
    NodeAssert.deepEqual(errors, []);
  } finally {
    await finishWorkspaceDesktop(app);
  }
  const record = JSON.parse(await NodeFSP.readFile(runtimePath, "utf8"));
  NodeAssert.equal(backend.service.exitCode, null);
  NodeAssert.equal(record.pid, backend.service.pid);
  NodeAssert.equal(record.environmentId, backend.descriptor.environmentId);
  NodeAssert.equal(record.runtimeMode, "standalone");
  console.log("The combined desktop paired without starting or stopping the independent server.");
}

async function exerciseDesktopSession(
  { backend, clientHome, stateDir, launch, route, handoff },
  relaunch,
) {
  const app = await launch(relaunch);
  const child = app.process();
  let page;
  let appVersion;
  const errors = [];
  try {
    appVersion = await app.evaluate(({ app }) => app.getVersion());
    // On Windows the process returned by Playwright can be a command interpreter.
    console.log(
      "Started isolated desktop client",
      await app.evaluate(() => process.pid),
      "launcher",
      child.pid,
    );
    page = await app.firstWindow({ timeout: 120_000 });
    page.setDefaultTimeout(60_000);
    page.on("pageerror", (error) => errors.push(error.name));
    await page.waitForURL((url) => url.protocol === "raylane:" && url.host === "app");
    if (!relaunch) await button(page, "Add pairing link").waitFor();
    NodeAssert.equal(
      await page.evaluate(() => window.desktopBridge?.getLocalServerMode()),
      "client-only",
    );
    const profilePath = await app.evaluate(({ app }) => app.getPath("userData"));
    NodeAssert.equal(NodePath.relative(NodePath.join(stateDir, "electron"), profilePath), "");
    const hostControls = await page.evaluate(async () => {
      const bridge = window.desktopBridge;
      return {
        hostEnabled: bridge.getLocalEnvironmentEnabled(),
        bootstraps: bridge.getLocalEnvironmentBootstraps().length,
        bundledUpdate: (await bridge.getUpdateState()).enabled,
        exposed: [
          "cliCommand",
          "updateCenter",
          "getDatabaseMigrationProgress",
          "setKeepAliveOnClientExit",
          "windowsDefenderExclusions",
        ].filter((key) => key in bridge),
      };
    });
    NodeAssert.deepEqual(hostControls, {
      hostEnabled: false,
      bootstraps: 0,
      bundledUpdate: false,
      exposed: [],
    });
    await NodeAssert.rejects(
      page.evaluate(() => window.desktopBridge.getServerExposureState()),
      /Local server controls are unavailable in the standalone client/,
    );
    if (!relaunch) {
      console.log("Loaded the desktop pairing screen without local hosting controls.");
      await pair(page, await issue(backend.origin));
      console.log("Paired the desktop to the independent server.");
    }
    await openHandoff(page, route, handoff);
    if (relaunch) {
      await approve(page).click();
      await approve(page).waitFor({ state: "hidden" });
      await button(page, "Stop generation").first().waitFor({ state: "hidden" });
      console.log("Restored the encrypted catalog and approved the pending turn after relaunch.");
    } else {
      await page.reload({ waitUntil: "domcontentloaded" });
      await approve(page).waitFor();
      NodeAssert.equal(new URL(page.url()).hash.slice(1).split("?")[0], route);
      console.log("Reloaded the pending Web conversation in the desktop client.");
    }
    await NodeAssert.rejects(NodeFSP.access(NodePath.join(clientHome, "userdata")), {
      code: "ENOENT",
    });
    const files = await NodeFSP.readdir(clientHome, { recursive: true });
    NodeAssert.ok(
      !files.some((path) =>
        ["server-runtime.json", "statev2.sqlite", "shell-environment-cache.json"].includes(
          NodePath.basename(path),
        ),
      ),
      "The client must not bootstrap a local server or discover the host shell.",
    );
    NodeAssert.deepEqual(errors, [], "Uncaught errors in the desktop client");
    console.log("Verified desktop client isolation. Requesting normal exit.");
  } catch (error) {
    console.error("Desktop check failed", error.message.split("\n").slice(0, 3).join(" "));
    if (page && !page.isClosed()) {
      const labels = await page.getByRole("button").allTextContents();
      console.error(
        "Desktop state",
        await page.evaluate(() => ({
          document: document.readyState,
          locale: document.documentElement.lang,
          bridge: !!window.desktopBridge,
          rendered: document.querySelector("#root")?.childElementCount,
          sessions: document.querySelectorAll("[data-v2-session-row]").length,
        })),
      );
      console.error(
        "Desktop actions",
        labels
          .map((text) => text.trim())
          .filter(Boolean)
          .slice(0, 14),
      );
    }
    throw error;
  } finally {
    await finishWorkspaceDesktop(app);
  }
  NodeAssert.equal(backend.service.exitCode, null);
  const response = await fetch(backend.origin + "/.well-known/raylane/environment");
  NodeAssert.equal((await response.json()).environmentId, backend.descriptor.environmentId);
  console.log("The same standalone server stayed available after desktop exit.");
  return appVersion;
}

async function run() {
  let backend;
  let ui;
  let browser;
  try {
    console.log("Started isolated workspace", process.pid, home);
    const port = await allocatePort();
    backend = await start(port, initialBuild);
    const issued = await issue(backend.origin, initialBuild);
    const webPort = await allocatePort();
    ui = await serveWeb(NodePath.resolve(targets["initial-web-dir"] ?? webDir), webPort);
    const url = ui.resolvedUrls.local[0];
    browser = await chromium.launch({
      headless: true,
      channel: process.env.RAYLANE_TEST_BROWSER_CHANNEL || undefined,
      args: ["--disable-gpu", "--no-proxy-server"],
      timeout: 60_000,
    });
    const context = await browser.newContext({
      locale: "en-US",
      viewport: { width: 1400, height: 900 },
    });
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(90_000);
    page.setDefaultTimeout(60_000);
    const pageErrors = [];
    page.on("pageerror", (error) => {
      pageErrors.push(error.name);
      console.error(
        "Workspace page error",
        error.stack?.split("\n").slice(0, 4).join("\n") ?? error.name,
      );
    });
    await page.goto(url, { waitUntil: "commit", timeout: 180_000 });
    console.log("Connected to the standalone Web origin.");
    await page.waitForLoadState("domcontentloaded");
    await button(page, "Add pairing link").waitFor();
    console.log("Loaded the Web pairing screen.");
    await pair(page, issued, { interruptDiscoveryAt: backend.origin });
    console.log("Paired Web with an API host on another origin.");
    try {
      await exercise(page, async () => {
        if (!targets["initial-web-dir"]) {
          await page.reload({ waitUntil: "domcontentloaded" });
          return;
        }
        const firstVersion = await webVersion(url);
        const entry = page.locator('script[type="module"][src]').first();
        const firstAsset = await entry.getAttribute("src");
        ui.httpServer.closeAllConnections();
        await ui.close();
        ui = await serveWeb(webDir, webPort);
        const nextVersion = await webVersion(url);
        NodeAssert.notEqual(firstVersion, nextVersion);
        await page.reload({ waitUntil: "domcontentloaded" });
        NodeAssert.notEqual(await entry.getAttribute("src"), firstAsset);
        console.log(
          "Reloaded the same origin across Web versions",
          firstVersion,
          "and",
          nextVersion,
        );
      });
    } catch (error) {
      console.error("Conversation check failed", error.message.split("\n")[0]);
      const labels = await page.getByRole("button").evaluateAll((buttons) =>
        buttons
          .map((element) => element.getAttribute("aria-label") || element.innerText)
          .filter(
            (name) =>
              name &&
              /terminal|changes|diff|shell|chat|approve|plan|submit|close|showcase/i.test(name),
          )
          .slice(0, 40),
      );
      console.error("Visible workspace actions", labels);
      const panel = page.locator("[data-side-chat-pane]").first();
      if (await panel.count()) {
        console.error(
          "Side conversation",
          await panel.evaluate((node) => ({
            composing: !!node.querySelector('[role="textbox"]')?.textContent?.trim(),
            running: !!node.querySelector('[aria-label="Stop generation"]'),
            recentText: node.innerText.trim().slice(-420),
          })),
        );
      }
      throw error;
    }
    const parentURL = page.url();
    const environmentId = backend.descriptor.environmentId;
    const pendingPrompt = "Continue the review after the server restarts.";
    await editor(page).fill(pendingPrompt);
    const documentBeforeRestart = await page.evaluateHandle(() => document);
    const connect = button(page, "Connect environment").first();
    await connect.click();
    const connected = page
      .getByRole("status")
      .filter({ hasText: /^Connected$/ })
      .first();
    await connected.waitFor();
    await stop(backend.service);
    await connected.waitFor({ state: "hidden" });
    const beforeUpgrade = backend.descriptor;
    backend = await start(port);
    NodeAssert.equal(backend.descriptor.environmentId, environmentId);
    if (targets["initial-server-dir"]) {
      NodeAssert.notEqual(beforeUpgrade.serverVersion, backend.descriptor.serverVersion);
      NodeAssert.equal(
        beforeUpgrade.orchestrationProtocolVersion,
        backend.descriptor.orchestrationProtocolVersion,
      );
    }
    await connected.waitFor({ timeout: 90_000 });
    await page.keyboard.press("Escape");
    await connected.waitFor({ state: "hidden" });
    NodeAssert.ok(await documentBeforeRestart.evaluate((root) => root === document));
    await documentBeforeRestart.dispose();
    NodeAssert.equal(page.url(), parentURL);
    NodeAssert.equal((await editor(page).innerText()).trim(), pendingPrompt);
    // The transport reconnects before every thread and the provider have caught up.
    await submitDraft(page);
    await button(page, "Stop generation").first().waitFor();
    await page.getByText(pendingPrompt, { exact: true }).first().waitFor();
    console.log("The server accepted the preserved draft after reconnect.");
    await approve(page).waitFor({ timeout: 120_000 });
    await approve(page).click();
    await approve(page).waitFor({ state: "hidden" });
    await button(page, "Stop generation").first().waitFor({ state: "hidden" });
    console.log("Reconnected without a reload, kept the draft and completed a new turn.");
    await page.reload({ waitUntil: "domcontentloaded" });
    await replay(page).waitFor();
    const resumedMessage = page.getByText(pendingPrompt, { exact: true });
    await resumedMessage.first().waitFor();
    NodeAssert.equal(
      await resumedMessage.count(),
      1,
      "A recovered prompt must be sent exactly once.",
    );
    await button(page, "Open side chat").first().waitFor();
    NodeAssert.equal(page.url(), parentURL);
    console.log("Reconnected to the same environment and conversation after a host restart.");
    let toolFailure;
    try {
      await checkDevelopmentTools(page);
    } catch (error) {
      toolFailure = error;
      console.error(
        "Development tools check failed",
        error.message.split("\n").slice(0, 4).join(" "),
      );
      const panels = await page.locator("[data-v2-panel-kind]").evaluateAll((nodes) =>
        nodes.map((n) => ({
          kind: n.getAttribute("data-v2-panel-kind"),
          tabs: n.querySelectorAll('[role="tab"]').length,
          hasInput: Boolean(n.querySelector("[data-workspace-focus-default]")),
          ...(["terminal", "diff"].includes(n.getAttribute("data-v2-panel-kind"))
            ? { message: n.innerText.slice(0, 260) }
            : {}),
        })),
      );
      console.error("Workspace panels", panels);
      const alerts = await page
        .locator('[role="alert"], [role="status"], [data-slot="toast-title"]')
        .allTextContents();
      console.error(
        "Workspace alerts",
        alerts
          .map((text) => text.trim().slice(0, 160))
          .filter(Boolean)
          .slice(0, 6),
      );
    }
    if (toolFailure) throw toolFailure;
    if (targets.desktop || targets["desktop-dir"] || targets.combined) {
      await checkDesktop(backend, page);
    }
    await checkModelAndQuestion(page);
    NodeAssert.deepEqual(pageErrors, [], "Uncaught errors in the standalone Web client");
    await context.close();
  } catch (error) {
    console.error("Workspace check failed", error.message.split("\n").slice(0, 4).join(" "));
    throw error;
  } finally {
    try {
      await stop(backend?.service);
      console.log("Stopped the isolated server.");
    } finally {
      try {
        await browser?.close();
        console.log("Closed the isolated browser.");
      } finally {
        ui?.httpServer.closeAllConnections();
        await ui?.close();
      }
    }
  }
}

try {
  await run();
} finally {
  await dispose();
}

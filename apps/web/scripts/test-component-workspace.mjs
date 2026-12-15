// Windows lab only. Use test-compiled helpers, real extracted payloads, a hidden
// Electron window and a disposable replay provider. No installer or live HKCU.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import { chromium } from "playwright";
import { preview } from "vite-plus";
import {
  compileClientUpdate,
  compileComponent,
  managerSources,
  setupSources,
  stageComponents,
} from "../../../scripts/lib/windows-components.ts";
import {
  allocatePort,
  approve,
  button,
  checkModelAndQuestion,
  createReplayHost,
  createReplayWorkspace,
  finishWorkspaceDesktop,
  host,
  launchWorkspaceDesktop,
  openProject,
  packagedClientExecutable,
  replay,
  submit,
  windows,
} from "./replay-workspace.mjs";

const { values: options } = NodeUtil.parseArgs({
  options: {
    "client-dir": { type: "string" },
    "server-dir": { type: "string" },
    "web-dir": { type: "string" },
    "initial-client-dir": { type: "string" },
    "initial-server-dir": { type: "string" },
    lifecycle: { type: "boolean" },
    tray: { type: "boolean" },
    routes: { type: "boolean" },
    pairing: { type: "boolean" },
    recovery: { type: "boolean" },
    "local-import": { type: "boolean" },
    "client-update": { type: "boolean" },
  },
});
if (!windows || !options["client-dir"] || !options["server-dir"] || !options["web-dir"])
  throw new Error("Specify --client-dir, --server-dir and --web-dir on Windows.");
const workspace = await createReplayWorkspace();
const { home, project } = workspace;
const base = NodePath.join(home, ".cobyte");
const hostHome = NodePath.join(base, "server");
const root = NodePath.join(home, "test-client", "中文 CoByte");
const stage = NodePath.join(home, "stage");
const env = { ...workspace.env, COBYTE_HOME: base, COBYTE_COMPONENT_LAB: home };
const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const manifest = async () =>
  JSON.parse(await NodeFSP.readFile(NodePath.join(root, "components.json"), "utf8"));
const runtime = NodePath.join(hostHome, "userdata", "server-runtime.json");
const data = NodePath.join(hostHome, "userdata", "statev2.sqlite");
const record = async () => JSON.parse(await NodeFSP.readFile(runtime, "utf8"));
const journal = NodePath.join(root, ".components-transaction.json");
const missing = (path) => NodeAssert.rejects(NodeFSP.access(path), { code: "ENOENT" });
const shortcuts = async () =>
  (await NodeFSP.readdir(NodePath.join(home, "Shell/Programs/Raylane Preview"))).sort();
const manager = async () =>
  NodePath.join(root, "Server", (await manifest()).server.directory, "CoByteServer.exe");
const control = async (action, session) => {
  const result = await exec(await manager(), ["--control", action], {
    env: { ...env, ...(session && { COBYTE_CLIENT_SESSION: session }) },
    windowsHide: true,
    timeout: 120000,
  });
  return JSON.parse(result.stdout);
};
async function until(description, check, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await NodeTimersPromises.setTimeout(350);
  }
  throw new Error("Timed out waiting for " + description);
}
const waitForState = (...states) =>
  until(states.join("/"), async () => {
    const status = await control("status");
    if (states.includes(status.state)) return status;
    if (status.state === "failed") throw new Error("Manager reported startup failure.");
  });
async function prepare(dir, client, server, version) {
  stageComponents(dir, NodePath.resolve(client), NodePath.resolve(server), version, true);
  await NodeFSP.copyFile(
    NodePath.join(dir, "Maintenance/ComponentSetup.exe"),
    NodePath.join(dir, "Uninstall CoByte Preview.exe"),
  );
}
const apply = async (selection, dir = stage, location = root) => {
  await NodeFSP.rm(NodePath.join(home, "message"), { force: true });
  const args = selection === "remove" ? ["remove", location] : ["apply", location, dir, selection];
  try {
    await exec(NodePath.join(dir, "Maintenance/ComponentSetup.exe"), args, {
      env: { ...env, COBYTE_COMPONENT_LAB_RETRY: "1" },
      windowsHide: true,
      timeout: 240000,
    });
  } catch (error) {
    if (error.code === 72) throw new Error("Interrupted during registration");
    const reason = await NodeFSP.readFile(NodePath.join(home, "message"), "utf8").catch(
      () => "unknown",
    );
    throw new Error("Maintenance " + selection + " failed. " + reason.split("\n")[0]);
  }
};
async function checkSetup(first) {
  const legacy = NodePath.join(home, "Legacy");
  await NodeFSP.mkdir(legacy);
  await NodeFSP.writeFile(NodePath.join(legacy, "CoByte.exe"), "unrelated");
  await NodeAssert.rejects(apply("1000000", first, legacy), /empty directory/);
  await NodeAssert.rejects(
    apply("1000000", first, NodePath.join(legacy, "nested")),
    /inside another/,
  );
  await NodeFSP.writeFile(NodePath.join(legacy, ".components-transaction.json"), "{}");
  await NodeAssert.rejects(apply("1000000", first, legacy));
  NodeAssert.equal(
    await NodeFSP.readFile(NodePath.join(legacy, "CoByte.exe"), "utf8"),
    "unrelated",
  );
  await NodeAssert.rejects(apply("0000000"), /Select Client/);
  await apply("1011000", first);
  const client = await manifest();
  NodeAssert.ok(client.signInClient && !client.server);
  await missing(NodePath.join(root, "Server"));
  NodeAssert.deepEqual(await shortcuts(), ["Raylane Client.lnk", "Raylane.lnk"]);
  await apply("1110000", first);
  NodeAssert.equal((await manifest()).client.directory, client.client.directory);
  NodeAssert.deepEqual(await shortcuts(), [
    "Raylane Client.lnk",
    "Raylane Server.lnk",
    "Raylane.lnk",
  ]);
  console.log(
    "Client-only selection, adding Server, empty selection and conflicting paths verified.",
  );
}

async function checkReleaseDeadline() {
  const check = NodePath.join(home, "HostChecks.exe");
  compileComponent(
    check,
    [...managerSources, "tests/HostTests"],
    true,
    "CoByte.Components.HostTests",
  );
  console.log(
    (await exec(check, [root], { env, windowsHide: true, timeout: 100000 })).stdout.trim(),
  );
}

async function checkRollback(before) {
  const current = await manifest();
  const check = NodePath.join(home, "MaintenanceChecks.exe");
  compileComponent(
    check,
    [...setupSources, "tests/MaintenanceTests"],
    true,
    "CoByte.Components.MaintenanceTests",
  );
  console.log(
    (await exec(check, [root, stage], { env, windowsHide: true, timeout: 90000 })).stdout.trim(),
  );
  const bundle = NodePath.join(stage, "bundle.json");
  const original = await NodeFSP.readFile(bundle, "utf8");
  try {
    const corrupt = JSON.parse(original);
    corrupt.server.protocol++;
    await NodeFSP.writeFile(bundle, JSON.stringify(corrupt));
    await NodeAssert.rejects(apply("1110001"), /incompatible/);
    corrupt.server.protocol--;
    corrupt.client.digest = "0".repeat(64);
    await NodeFSP.writeFile(bundle, JSON.stringify(corrupt));
    await NodeAssert.rejects(apply("1110010"), /Damaged package/);
  } finally {
    await NodeFSP.writeFile(bundle, original);
  }
  await untouched(before);
  NodeAssert.deepEqual(await manifest(), current);
  await NodeFSP.writeFile(NodePath.join(home, "interrupt-registration"), "");
  await NodeAssert.rejects(apply("0100100"), /Interrupted during registration/);
  await NodeFSP.access(journal);
  await NodeAssert.rejects(apply("0000000"), /Select Client/);
  await missing(journal);
  NodeAssert.deepEqual(await manifest(), current);
  NodeAssert.deepEqual(await shortcuts(), [
    "Raylane Client.lnk",
    "Raylane Server.lnk",
    "Raylane.lnk",
  ]);
  await untouched(before);
  console.log(
    "Rejected incompatible and corrupt payloads. Recovered registration after an interrupted removal.",
  );
}

async function checkMigration() {
  await missing(runtime);
  const current = await manifest();
  const db = new NodeSqlite.DatabaseSync(data);
  try {
    db.exec(
      "INSERT INTO effect_sql_migrations (migration_id, name) VALUES (9999999, 'component_fixture')",
    );
    await NodeAssert.rejects(apply("1100001"), /migration history/);
    NodeAssert.deepEqual(await manifest(), current);
    NodeAssert.equal((await control("start")).state, "failed");
    await missing(runtime);
    NodeAssert.equal(
      db
        .prepare("SELECT count(*) AS n FROM effect_sql_migrations WHERE migration_id = 9999999")
        .get().n,
      1,
    );
  } finally {
    db.exec(
      "DELETE FROM effect_sql_migrations WHERE migration_id = 9999999 AND name = 'component_fixture'",
    );
    db.close();
  }
  console.log(
    "A future migration blocked replacement and startup without modifying the database history.",
  );
}
const query = (sql, ...params) => {
  const db = new NodeSqlite.DatabaseSync(data, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
};
const pending = () =>
  query(
    "select runtime_request_id as id, thread_id as thread from orchestration_v2_projection_runtime_requests where status='pending'",
  );
async function untouched(before) {
  const now = await record();
  for (const key of ["pid", "startedAt", "environmentId", "ownerId", "port"])
    NodeAssert.equal(now[key], before[key]);
  const response = await fetch(new URL("/.well-known/cobyte/environment", now.origin), {
    redirect: "error",
  });
  NodeAssert.equal((await response.json()).environmentId, before.environmentId);
}

let desktop,
  page,
  browser,
  ui,
  web,
  session,
  finished = false;
async function openDesktop(plannedSession) {
  const installed = await manifest();
  session = plannedSession ?? NodeCrypto.randomUUID().replaceAll("-", "");
  desktop = await launchWorkspaceDesktop({
    home,
    env: { ...env, COBYTE_CLIENT_SESSION: session },
    packagedClient: NodePath.join(NodePath.basename(root), "Client", installed.client.directory),
  });
  page = await desktop.firstWindow({ timeout: 90000 });
  page.setDefaultTimeout(45000);
  await page.waitForURL((url) => url.protocol === "cobyte:" && url.host === "app");
  await page.waitForFunction(
    () => typeof window.desktopBridge?.manageLocalComponent === "function",
  );
  NodeAssert.equal(
    await page.evaluate(() => window.desktopBridge.getLocalServerMode()),
    "client-only",
  );
  NodeAssert.equal(
    await page.evaluate(() => window.desktopBridge.getLocalEnvironmentBootstraps().length),
    0,
  );
  if ((await desktop.evaluate(() => process.execPath)).endsWith("Raylane Client.exe")) {
    NodeAssert.equal(
      await page.evaluate(() => window.desktopBridge.getAppBranding().baseName),
      "Raylane Client",
    );
    await page.waitForFunction(async () => {
      const image = new Image();
      image.src = "/favicon-32x32.png";
      await image.decode();
      return image.naturalWidth === 32;
    });
  }
}
async function closeDesktop(mode = "quit") {
  if (!desktop) return;
  const client = desktop;
  if (mode === "window")
    await client.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((window) => window.close()),
    );
  if (mode === "abrupt") {
    const child = client.process();
    // On Windows Playwright may expose the command interpreter as its child.
    // Terminate only this lab main process from inside its own runtime.
    const identity = await client.evaluate(() => ({
      root: process.env.COBYTE_COMPONENT_LAB,
      executable: process.execPath,
      pid: process.pid,
    }));
    NodeAssert.equal(identity.root, home);
    NodeAssert.equal(
      identity.executable,
      await packagedClientExecutable(
        NodePath.join(root, "Client", (await manifest()).client.directory),
      ),
    );
    const exit = NodeEvents.once(child, "exit");
    await client
      .evaluate((_electron, pid) => {
        if (process.pid !== pid) throw new Error("Unexpected Client instance");
        setImmediate(() => process.kill(process.pid, "SIGKILL"));
      }, identity.pid)
      .catch((error) => {
        if (!/closed|disconnected|destroyed/i.test(error.message)) throw error;
      });
    await exit;
  } else await finishWorkspaceDesktop(client, { relaunchRequested: mode !== "quit" });
  desktop = undefined;
}
const invoke = (action) =>
  page.evaluate((verb) => window.desktopBridge.manageLocalComponent(verb), action);

async function connectWeb() {
  const directory = NodePath.resolve(options["web-dir"]);
  ui = await preview({
    configFile: false,
    root: NodePath.dirname(directory),
    logLevel: "error",
    build: { outDir: NodePath.basename(directory) },
    preview: { host, port: await allocatePort(), strictPort: true },
  });
  browser = await chromium.launch({
    headless: true,
    args: ["--disable-gpu", "--no-proxy-server"],
    timeout: 60000,
  });
  web = await browser.newPage({ locale: "en-US", viewport: { width: 1400, height: 900 } });
  web.setDefaultTimeout(60000);
  await web.goto(ui.resolvedUrls.local[0], { waitUntil: "domcontentloaded" });
  NodeAssert.equal(await web.evaluate(() => typeof window.desktopBridge), "undefined");
  const issued = await control("pair");
  NodeAssert.ok(issued.pairUrl);
  await button(web, "Add pairing link").click();
  const dialog = web.getByRole("dialog", { name: "Add Environment" });
  await dialog.getByLabel("Host", { exact: true }).fill(issued.pairUrl);
  await button(dialog, "Add environment").click();
  await dialog.waitFor({ state: "hidden" });
}

async function handoff(thread) {
  NodeAssert.match(thread, /^[\w-]+$/);
  const row = page.locator('[data-v2-session-row$="' + thread + '"]');
  await row.getByRole("button").first().click();
  await approve(page).waitFor();
  NodeAssert.ok(new URL(page.url()).hash.split("?")[0].endsWith("/" + thread));
}

async function checkApproval(request) {
  await approve(page).click();
  await approve(web).waitFor({ state: "hidden" });
  await replay(web).waitFor();
  await button(web, "Stop generation").first().waitFor({ state: "hidden" });
  NodeAssert.equal(pending().length, 0);
  const events = query(
    "select e.payload_json from orchestration_events e join orchestration_command_receipts c on e.command_id=c.command_id where e.stream_id=? and e.event_type='runtime-request.updated' and c.command_type='runtime-request.respond' and c.status='accepted'",
    request.thread,
  )
    .map((row) => JSON.parse(row.payload_json))
    .filter((event) => event.id === request.id && event.status !== "pending");
  NodeAssert.equal(events.length, 1, "An approval must resolve exactly once.");
}

async function checkLocalImport() {
  const source = NodePath.join(base, "userdata");
  const folder = NodePath.join(home, "中文 子项目");
  const scratch = NodePath.join(base, "scratch", "temporary");
  await NodeFSP.mkdir(source, { recursive: true });
  await NodeFSP.mkdir(folder);
  await NodeFSP.mkdir(scratch, { recursive: true });
  const settings = NodePath.join(source, "settings.json");
  await NodeFSP.writeFile(
    settings,
    JSON.stringify({
      providerInstances: {
        devReplay: { driver: "acpRegistry", displayName: "Replay (dev)", enabled: true },
        customProfile: {
          driver: "claudeAgent",
          displayName: "Local testing profile",
          enabled: true,
          environment: [{ name: "TOKEN", value: "PRIVATE-MARKER", sensitive: true }],
        },
      },
      defaultModelSelection: { instanceId: "devReplay", model: "showcase" },
      projectSettingsFolded: true,
      projectSettingsOverrides: {
        parent: {
          defaultModelSelection: { instanceId: "devReplay", model: "showcase" },
          defaultThreadEnvMode: "local",
          defaultAutoPull: true,
          defaultProjectScripts: [{ command: "SHOULD-NOT-RUN" }],
        },
      },
    }),
  );
  const file = NodePath.join(source, "statev2.sqlite");
  const sourceDb = new NodeSqlite.DatabaseSync(file);
  try {
    sourceDb.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT,parent_project_id TEXT,
    default_model_selection_json TEXT,default_thread_env_mode TEXT,project_icon_json TEXT,tracked_folders_json TEXT,
    pinned_at TEXT,archived_at TEXT,deleted_at TEXT,scripts_json TEXT);
    CREATE TABLE projection_threads(content TEXT); INSERT INTO projection_threads VALUES ('OLD-THREAD-MARKER');`);
    const insert = sourceDb.prepare(
      "INSERT INTO projection_projects VALUES (?, ?, ?, ?, ?, 'local',NULL,'[]',NULL,NULL,NULL,'no-script')",
    );
    const model = JSON.stringify({ instanceId: "external", model: "stale" });
    insert.run("parent", "Migrated project", project, null, model);
    insert.run("child", "Nested project", folder, "parent", null);
    insert.run("scratch", "Temporary project", scratch, null, null);
    insert.run("missing", "Missing project", NodePath.join(home, "missing"), null, null);
    const files = [settings, file, file + "-wal"];
    const original = await Promise.all(files.map((f) => NodeFSP.readFile(f)));
    await apply("1100000");
    await openDesktop();
    await button(page, "Start local Server").click();
    await button(page, "Pair local Server").waitFor();
    await NodeFSP.writeFile(NodePath.join(home, "consent"), "");
    await button(page, "Pair local Server").click();
    await button(page, "Add project").first().waitFor();
    const envId = (await record()).environmentId;
    const openImport = async () => {
      await page.evaluate((id) => {
        location.hash =
          "/settings/bots-remote?machine=" + id + "&environmentId=" + id + "#config-sync";
      }, envId);
      const entry = page.getByTestId("local-workspace-import");
      await button(entry, "Import from CoByte").click();
      const dialog = page
        .getByRole("dialog")
        .filter({ has: page.getByText("Import from CoByte", { exact: true }) })
        .last();
      await dialog.getByText("Migrated project", { exact: true }).waitFor();
      return page.getByRole("dialog").last();
    };
    const countThreads = () =>
      query("SELECT count(*) AS n FROM orchestration_v2_projection_threads")[0].n;
    const activeProjects = () =>
      query(
        "SELECT project_id AS id, title, workspace_root AS root, parent_project_id AS parent, scripts_json AS scripts FROM projection_projects WHERE deleted_at IS NULL",
      );
    const before = activeProjects();
    NodeAssert.equal(countThreads(), 0);
    let dialog = await openImport();
    NodeAssert.equal(
      await dialog.getByRole("checkbox", { name: "Temporary project" }).isChecked(),
      false,
    );
    NodeAssert.equal(
      await dialog.getByRole("checkbox", { name: "Missing project" }).isDisabled(),
      true,
    );
    NodeAssert.doesNotMatch(await dialog.innerText(), /PRIVATE-MARKER|OLD-THREAD-MARKER/);
    await button(dialog, "Review selection").click();
    await button(dialog, "Confirm import").waitFor();
    await button(dialog, "Cancel").click();
    await dialog.waitFor({ state: "hidden" });
    NodeAssert.deepEqual(activeProjects(), before);
    console.log(
      "Import preview found the active WAL, skipped scratch and missing directories and cancelled without changes.",
    );
    await openImport();
    await button(dialog, "Review selection").click();
    await button(dialog, "Confirm import").click();
    await dialog.getByText("Import results", { exact: true }).waitFor();
    const after = activeProjects();
    const parent = after.find((p) => p.root === project);
    NodeAssert.ok(parent);
    NodeAssert.equal(after.length, before.length + 2);
    NodeAssert.equal(after.find((p) => p.root === folder)?.parent, parent.id);
    NodeAssert.equal(parent.scripts, "[]");
    NodeAssert.equal(countThreads(), 0);
    const stored = JSON.parse(
      await NodeFSP.readFile(NodePath.join(hostHome, "userdata/settings.json"), "utf8"),
    );
    NodeAssert.equal(stored.providerInstances.customProfile.enabled, false);
    NodeAssert.equal(stored.providerInstances.devReplay.enabled, true);
    const defaults = stored.projectSettingsOverrides[parent.id];
    NodeAssert.deepEqual(defaults.defaultModelSelection, {
      instanceId: "devReplay",
      model: "showcase",
    });
    NodeAssert.equal(defaults.defaultThreadEnvMode, "local");
    NodeAssert.equal(defaults.defaultAutoPull, false);
    NodeAssert.doesNotMatch(
      JSON.stringify(stored),
      /PRIVATE-MARKER|OLD-THREAD-MARKER|SHOULD-NOT-RUN|stale/,
    );
    console.log(
      "Imported two project roots with hierarchy, a disabled template and a mapped provider. Zero old threads.",
    );
    await button(dialog, "New thread in Migrated project").click();
    NodeAssert.deepEqual(
      Object.entries(stored.providerInstances)
        .filter(([, config]) => config.enabled !== false)
        .map(([id]) => id),
      ["devReplay"],
    );
    await submit(page, "Check the file before applying the local change.");
    await approve(page).waitFor();
    await approve(page).click();
    await replay(page).waitFor();
    await button(page, "Stop generation").first().waitFor({ state: "hidden" });
    NodeAssert.equal(countThreads(), 1);
    await closeDesktop();
    await openDesktop();
    await page.locator("[data-v2-session-row]").first().waitFor();
    dialog = await openImport();
    NodeAssert.equal(
      await dialog.getByRole("checkbox", { name: "Migrated project" }).isDisabled(),
      true,
    );
    await button(dialog, "Review selection").click();
    await button(dialog, "Confirm import").click();
    await dialog.getByText("Import results", { exact: true }).waitFor();
    NodeAssert.deepEqual(activeProjects(), after);
    NodeAssert.equal(countThreads(), 1);
    NodeAssert.deepEqual(await Promise.all(files.map((f) => NodeFSP.readFile(f))), original);
    console.log(
      "Started one fresh thread, approved a replay turn, restarted Client and repeated import with no duplicates or source writes.",
    );
    await closeDesktop();
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Interrupt");
    NodeAssert.equal((await control("exit")).state, "exiting");
    await apply("remove");
  } finally {
    sourceDb.close();
  }
}

async function checkClientUpdate(first) {
  await apply("1110100", first);
  const original = await manifest();
  const { client } = JSON.parse(
    await NodeFSP.readFile(NodePath.join(stage, "bundle.json"), "utf8"),
  );
  await NodeFSP.writeFile(NodePath.join(stage, "client.json"), JSON.stringify(client));
  compileClientUpdate(stage, true);
  const update = () =>
    exec(NodePath.join(stage, "ClientUpdate.exe"), ["apply", root, stage, "client-only"], {
      env,
      windowsHide: true,
      timeout: 90000,
    });
  const after = NodePath.join(home, "fail-after-startup");
  await NodeFSP.writeFile(after, "");
  await NodeAssert.rejects(update(), (error) => error.code >>> 0 === 0xc0000005);
  await missing(after);
  NodeAssert.deepEqual(await manifest(), original);
  await missing(journal);

  for (const fault of ["access", "clr"]) {
    const before = NodePath.join(home, "fail-before-startup");
    const previous = await manifest();
    await NodeFSP.writeFile(before, fault);
    await update();
    await missing(before);
    const next = await manifest();
    NodeAssert.notEqual(next.client.directory, previous.client.directory);
    NodeAssert.deepEqual(next, {
      ...original,
      version: client.version,
      client: { ...client, directory: next.client.directory },
    });
    await missing(journal);
    await missing(NodePath.join(home, "maintenance.log"));
  }
  console.log("Client update recovered both startup faults without replay or Server maintenance.");
}

async function checkPairing() {
  await apply("1110000");
  const launcher = NodePath.join(root, "CoByte.exe");
  const settings = () => exec(launcher, ["--preferences", "settings"], { env, windowsHide: true });
  const failBefore = NodePath.join(home, "fail-before-startup");
  await NodeFSP.writeFile(failBefore, "");
  const read = await settings();
  await missing(failBefore);
  NodeAssert.equal(JSON.parse(read.stdout).launch, "both");
  await NodeFSP.writeFile(NodePath.join(home, "fail-after-startup"), "");
  await NodeAssert.rejects(settings(), (error) => error.code >>> 0 === 0xc0000005);
  await NodeFSP.writeFile(failBefore, "");
  NodeAssert.equal((await control("status")).state, "stopped");
  await missing(failBefore);
  await openDesktop();
  await button(page, "Start local Server").click();
  await button(page, "Pair local Server").waitFor();
  const before = await record();
  const denied = await control("pair");
  NodeAssert.equal(denied.pairUrl, null);
  NodeAssert.equal(denied.context.environmentId, before.environmentId);
  NodeAssert.equal(denied.context.origin, before.origin);
  NodeAssert.ok(!(await invoke("pair")).pairUrl);
  await NodeFSP.writeFile(NodePath.join(home, "consent"), "");
  await button(page, "Pair local Server").click();
  await button(page, "Add project").first().waitFor();
  await closeDesktop();
  await NodeFSP.rm(NodePath.join(home, "consent"));
  await openDesktop();
  await button(page, "Add project").first().waitFor();
  await until(
    "authenticated Client after reopen",
    async () => (await control("status")).clients >= 1,
  );
  await untouched(before);
  await closeDesktop();
  NodeAssert.equal((await control("exit")).state, "exiting");
  await apply("remove");
  console.log("Verified local pairing, denied consent and reconnect without a second pairing.");
}

async function checkTray() {
  await apply("0100000");
  const check = NodePath.join(home, "TrayChecks.exe");
  compileComponent(
    check,
    [...managerSources, "tests/PrivateDesktop", "tests/TrayTests"],
    true,
    "CoByte.Components.TrayTests",
  );
  const { stdout } = await exec(check, [root], {
    env,
    windowsHide: true,
    timeout: 540000,
    maxBuffer: 8 * 1024 * 1024,
  });
  NodeAssert.match(stdout, /Tray menu checks passed\./u);
  await missing(runtime);
  await apply("remove");
  console.log("Tray menu checks passed. The Server-only installation was removed.");
}

// Use the launcher's real decision and file checks. Only substitute the final spawn
// to attach Playwright and prevent foreground windows in the developer's session.
async function checkRoutes() {
  const check = NodePath.join(home, "RouteChecks.exe");
  compileComponent(
    check,
    ["Launcher", "tests/ComponentTests"],
    true,
    "CoByte.Components.ComponentTests",
  );
  for (const selection of ["1011000", "0110100", "1110000"]) {
    await apply(selection);
    const record = await manifest();
    for (const entry of ["auto", "--client", "--server"]) {
      const plan = JSON.parse(
        (await exec(check, [root, entry], { env, windowsHide: true })).stdout,
      );
      const expectClient = selection[0] === "1" && entry !== "--server";
      const expectServer = selection[1] === "1" && entry !== "--client";
      NodeAssert.equal(plan.length, Number(expectClient) + Number(expectServer));
      let tray;
      if (expectServer) {
        NodeAssert.equal(plan[0].file, await manager());
        NodeAssert.equal(plan[0].args, entry === "--server" ? "--open" : "--background");
        tray = NodeChildProcess.spawn(plan[0].file, [plan[0].args], {
          env: { ...env, ...(plan[0].session && { COBYTE_CLIENT_SESSION: plan[0].session }) },
          cwd: NodePath.dirname(plan[0].file),
          stdio: "ignore",
          windowsHide: true,
        });
        await NodeEvents.once(tray, "spawn");
      }
      if (expectClient) {
        const client = plan.at(-1);
        NodeAssert.equal(
          client.file,
          NodePath.join(root, "Client", record.client.directory, "Raylane Client.exe"),
        );
        NodeAssert.equal(client.args, "");
        NodeAssert.ok(client.session);
        await openDesktop(client.session);
        NodeAssert.equal(
          await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
          1,
        );
      }
      NodeAssert.equal(Boolean(desktop), expectClient);
      if (expectServer) {
        const up = await waitForState("ready", "busy");
        NodeAssert.ok(Number(await NodeFSP.readFile(NodePath.join(home, "tray.pid"), "utf8")) > 0);
        NodeAssert.equal(tray.exitCode, null);
        await untouched(up);
        if (desktop) await closeDesktop();
        await untouched(up);
        const exited = NodeEvents.once(tray, "exit");
        await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
        NodeAssert.equal((await control("exit")).state, "exiting");
        NodeAssert.equal((await exited)[0], 0);
      } else if (desktop) await closeDesktop();
      await missing(runtime);
      console.log(
        "Route",
        selection.slice(0, 2),
        entry,
        "windows",
        Number(expectClient),
        "servers",
        Number(expectServer),
      );
    }
  }
  await apply("remove");
  await missing(NodePath.join(root, "components.json"));
  console.log((await exec(check, [root, "removed"], { env, windowsHide: true })).stdout.trim());
}

async function checkActivationFailure(first) {
  await apply("0100000", first);
  await missing(NodePath.join(root, "Client"));
  const previous = await manifest();
  await missing(data);
  const empty = new NodeSqlite.DatabaseSync(data);
  try {
    empty.exec(
      "CREATE TABLE fixture_data (value TEXT); INSERT INTO fixture_data VALUES ('retained')",
    );
    empty.exec(
      "CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY NOT NULL, created_at datetime NOT NULL DEFAULT current_timestamp, name VARCHAR(255) NOT NULL)",
    );
    empty.exec(
      "CREATE TRIGGER fail_migration BEFORE INSERT ON effect_sql_migrations BEGIN SELECT RAISE(ABORT, 'isolated migration failure'); END",
    );
  } finally {
    empty.close();
  }
  await apply("0100001");
  const next = await manifest();
  NodeAssert.deepEqual(next.previousServer, previous.server);
  const backups = NodePath.join(base, "components", next.id, "backups");
  const copies = await NodeFSP.readdir(backups);
  NodeAssert.equal(copies.length, 1);
  const snapshot = NodePath.join(backups, copies[0]);
  const db = new NodeSqlite.DatabaseSync(NodePath.join(snapshot, "statev2.sqlite"), {
    readOnly: true,
  });
  try {
    NodeAssert.equal(db.prepare("SELECT value FROM fixture_data").get().value, "retained");
  } finally {
    db.close();
  }
  const saved = JSON.parse(
    await NodeFSP.readFile(NodePath.join(snapshot, "previous.json"), "utf8"),
  );
  NodeAssert.deepEqual(saved, previous);
  const failed = await control("start");
  NodeAssert.equal(failed.state, "failed");
  NodeAssert.ok(failed.reason.includes(backups));
  await missing(runtime);
  NodeAssert.equal(query("SELECT count(*) AS n FROM effect_sql_migrations")[0].n, 0);
  NodeAssert.equal(query("SELECT value FROM fixture_data")[0].value, "retained");
  console.log(
    "Injected migration failure refused activation, kept data and retained matching binaries and backup.",
  );
  const repair = new NodeSqlite.DatabaseSync(data);
  try {
    repair.exec("DROP TRIGGER fail_migration");
  } finally {
    repair.close();
  }
  const active = await control("start");
  NodeAssert.ok(active.origin);
  NodeAssert.ok(query("SELECT count(*) AS n FROM effect_sql_migrations")[0].n > 0);
  NodeAssert.equal(query("SELECT value FROM fixture_data")[0].value, "retained");
  await untouched(active);
  await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
  NodeAssert.equal((await control("exit")).state, "exiting");
  await apply("remove");
  await missing(NodePath.join(root, "components.json"));
  console.log(
    "Removing the fault allowed the same build to migrate and serve the retained database.",
  );
}

async function checkSingleClient() {
  const executable = await packagedClientExecutable(
    NodePath.join(root, "Client", (await manifest()).client.directory),
  );
  await desktop.evaluate(({ app, BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.focus = () => {};
    globalThis.secondActivations = 0;
    app.on("second-instance", () => globalThis.secondActivations++);
  });
  const requests = [0, 1].map(() =>
    exec(
      executable,
      ["--disable-gpu", "--user-data-dir=" + NodePath.join(home, "electron-profile")],
      { cwd: home, env, windowsHide: true, timeout: 30000 },
    ),
  );
  await Promise.all(requests);
  await until("both activations", () => desktop.evaluate(() => globalThis.secondActivations === 2));
  NodeAssert.equal(
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
    1,
  );
  console.log("Two concurrent Client launches activated one existing window.");
}

async function checkIdentity(before, external) {
  const saved = await NodeFSP.readFile(runtime);
  const recordFromElsewhere = await NodeFSP.readFile(external);
  try {
    for (const change of [
      { environmentId: "unknown-environment" },
      { orchestrationProtocolVersion: 1234 },
      { startedAt: "2000-01-01T00:00:00.000Z" },
      { ownerId: "invalid-owner" },
    ]) {
      await NodeFSP.writeFile(runtime, JSON.stringify({ ...before, ...change }));
      const state = await control("stop");
      NodeAssert.equal(state.state, "unknown");
      NodeAssert.ok(state.running == null, "Do not display an unknown count as zero.");
    }
    await NodeFSP.writeFile(runtime, recordFromElsewhere);
    NodeAssert.equal((await control("stop")).state, "external");
    NodeAssert.equal((await control("start")).state, "external");
  } finally {
    await NodeFSP.writeFile(runtime, saved);
  }
  await untouched(before);
  console.log(
    "Spoofed identity, protocol, owner, start time and external discovery did not confer control.",
  );
}

async function checkCrashes() {
  const trayPid = async () =>
    Number(await NodeFSP.readFile(NodePath.join(home, "tray.pid"), "utf8").catch(() => ""));
  // The crash test owns the tray itself, not its supervising process.
  const worker = NodePath.join(NodePath.dirname(await manager()), "Raylane.Server.exe");
  const child = NodeChildProcess.spawn(worker, ["--attach"], {
    env,
    cwd: root,
    windowsHide: true,
    stdio: "ignore",
  });
  await NodeEvents.once(child, "spawn");
  try {
    await until("test tray", async () => (await trayPid()) === child.pid);
    const command = await manager();
    await Promise.all([
      invoke("start"),
      exec(command, ["--background"], { env, windowsHide: true, timeout: 120000 }),
      exec(command, ["--background"], { env, windowsHide: true, timeout: 120000 }),
    ]);
    const up = await waitForState("ready", "busy");
    const original = await record();
    NodeAssert.equal(up.pid, original.pid);
    NodeAssert.equal(await trayPid(), child.pid);
    console.log("Simultaneous starts reused one tray and one Server", original.pid);
    const closed = NodeEvents.once(child, "exit");
    child.kill("SIGKILL");
    await closed;
    const after = await control("start");
    NodeAssert.equal(after.pid, original.pid);
    NodeAssert.ok((await trayPid()) && (await trayPid()) !== child.pid);
    await untouched(original);
    console.log("After a tray crash, a replacement verified the original owner and reattached.");
    return original;
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = NodeEvents.once(child, "exit");
      child.kill("SIGKILL");
      await closed;
    }
  }
}

async function checkClientExit() {
  const occupied = await record();
  await invoke("stop-on-quit");
  await closeDesktop("abrupt");
  await untouched(occupied);
  await openDesktop();
  NodeAssert.equal((await invoke("status")).stopOnQuit, true);
  NodeAssert.equal((await invoke("start")).environmentId, occupied.environmentId);
  await closeDesktop();
  await untouched(occupied);
  console.log(
    "A hard Client exit and quitting a later Client both left the original Server running.",
  );
  await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
  await control("stop");
  await waitForState("stopped");
  await missing(runtime);

  const other = NodeNet.createServer((socket) => socket.destroy());
  try {
    other.listen(occupied.port, host);
    await NodeEvents.once(other, "listening");
    const failed = await control("start");
    NodeAssert.equal(failed.state, "failed");
    await missing(runtime);
    NodeAssert.ok(other.listening);
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
  console.log("Occupied port produced a retryable error and the unrelated listener survived.");
  await openDesktop();
  NodeAssert.equal((await invoke("start")).environmentId, occupied.environmentId);
  const started = await record();
  NodeAssert.notEqual(started.pid, occupied.pid);
  await closeDesktop("window");
  await untouched(started);
  NodeAssert.notEqual(
    (await control("on-quit", NodeCrypto.randomUUID().replaceAll("-", ""))).state,
    "stopped",
  );
  await untouched(started);
  await control("stop");
  await waitForState("stopped");
  await openDesktop();
  NodeAssert.equal((await invoke("start")).environmentId, occupied.environmentId);
  await closeDesktop();
  await waitForState("stopped");
  await missing(runtime);
  console.log(
    "Closing the last window kept Server active. Only an explicit exit by the starting Client stopped it.",
  );
}

async function checkInteractiveWork(server) {
  await checkModelAndQuestion(web, async () => {
    const state = await until("host question", async () => {
      const status = await control("status");
      return status.questions === 1 && status;
    });
    NodeAssert.equal(state.approvals, 0);
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
    NodeAssert.equal((await control("stop")).state, "waiting");
    NodeAssert.equal((await control("cancel")).state, "busy");
  });
  await button(web.locator('[data-cobyte-quick-commands-bar="expanded"]'), "Terminal").click();
  const terminal = web.locator('[data-v2-panel-kind="terminal"]');
  await terminal
    .locator('[data-workspace-focus-default][aria-busy="false"]')
    .waitFor({ state: "attached" });
  await until("active terminal", async () => (await control("status")).terminals > 0);
  await NodeFSP.writeFile(NodePath.join(home, "decision"), "Cancel");
  const rejected = await control("restart");
  NodeAssert.equal(rejected.state, "busy");
  NodeAssert.ok(rejected.terminals > 0);
  NodeAssert.equal(rejected.pid, server.pid);
  await NodeFSP.writeFile(NodePath.join(home, "decision"), "Interrupt");
  const restarted = await control("restart");
  NodeAssert.equal(restarted.environmentId, server.environmentId);
  NodeAssert.notEqual(restarted.pid, server.pid);
  NodeAssert.notEqual(restarted.ownerId, server.ownerId);
  console.log(
    "Real pending question and terminal counted. Restart cancelled, then explicitly interrupted and verified.",
  );
}

async function checkLifecycle() {
  const remote = await createReplayHost(workspace, {
    serverNode: NodePath.resolve(options["server-dir"], "runtime/node.exe"),
    bin: NodePath.resolve(options["server-dir"], "server/bin.mjs"),
  });
  const backend = await remote.start(await allocatePort());
  try {
    await apply("1010000");
    await openDesktop();
    NodeAssert.equal((await invoke("status")).state, "missing");
    await page.getByText("Run setup and select Server to add it here.", { exact: true }).waitFor();
    await checkSingleClient();
    const issued = await remote.issue(backend.origin);
    await button(page, "Add pairing link").click();
    const dialog = page.getByRole("dialog", { name: "Add Environment" });
    await dialog.getByLabel("Host", { exact: true }).fill(issued.pairUrl);
    await button(dialog, "Add environment").click();
    await dialog.waitFor({ state: "hidden" });
    await openProject(page, project);
    await submit(page, "Review the remote change before applying it.");
    await approve(page).waitFor();
    const url = page.url();
    console.log("Remote-only Client reached an approval.");
    await apply("1110000");
    NodeAssert.equal((await invoke("status")).state, "stopped");
    const before = await checkCrashes();
    NodeAssert.notEqual(before.environmentId, backend.descriptor.environmentId);
    await checkIdentity(before, remote.runtimePath);
    NodeAssert.equal(page.url(), url);
    await approve(page).click();
    await replay(page).waitFor();
    await button(page, "Stop generation").first().waitFor({ state: "hidden" });
    NodeAssert.equal(page.url(), url);
    NodeAssert.equal(backend.service.exitCode, null);
    console.log(
      "Adding and starting local Server preserved the selected remote thread and its approval.",
    );
    await checkClientExit();
    await control("exit");
    await apply("remove");
    await missing(NodePath.join(root, "components.json"));
    NodeAssert.equal(backend.service.exitCode, null);
    console.log("Removed the local components without interrupting the remote owner.");
  } finally {
    await remote.stop(backend.service);
  }
}

try {
  await NodeFSP.writeFile(NodePath.join(home, ".component-lab"), "");
  await NodeFSP.mkdir(NodePath.join(base, "client"), { recursive: true });
  await NodeFSP.cp(workspace.data, hostHome, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(base, "client/client-settings.json"),
    JSON.stringify({ language: "en" }),
  );
  console.log("Lab", home);
  await prepare(stage, options["client-dir"], options["server-dir"], "0.1.0-local.18");
  let first = stage;
  if (options["initial-client-dir"] || options["initial-server-dir"]) {
    first = NodePath.join(home, "initial");
    await prepare(
      first,
      options["initial-client-dir"] ?? options["client-dir"],
      options["initial-server-dir"] ?? options["server-dir"],
      "0.1.0-local.16",
    );
  }
  if (options["client-update"]) {
    await checkClientUpdate(first);
  } else if (options["local-import"]) {
    await checkLocalImport();
  } else if (options.recovery) {
    await checkActivationFailure(first);
  } else if (options.pairing) {
    await checkPairing();
  } else if (options.tray) {
    await checkTray();
  } else if (options.routes) {
    await checkRoutes();
  } else if (options.lifecycle) {
    await checkLifecycle();
  } else {
    await checkSetup(first);
    const check = NodePath.join(home, "EntryChecks.exe");
    compileComponent(
      check,
      ["Launcher", "tests/ComponentTests"],
      true,
      "CoByte.Components.ComponentTests",
    );
    console.log((await exec(check, [root], { env, windowsHide: true })).stdout.trim());
    const previous = await manifest();
    await openDesktop();
    console.log("Component bridge active.");
    await button(page, "Start local Server").click();
    const up = await until("local startup", async () => {
      const state = await invoke("status");
      return state.origin && state;
    });
    const before = await record();
    NodeAssert.equal(up.environmentId, before.environmentId);
    NodeAssert.equal(up.stopOnQuit, false);
    console.log("Started local Server", before.pid, before.serverVersion);
    await button(page, "Pair local Server").waitFor();
    NodeAssert.ok(
      !(await invoke("pair")).pairUrl,
      "Denying consent must not produce a credential.",
    );
    await NodeFSP.writeFile(NodePath.join(home, "consent"), "");
    await button(page, "Pair local Server").click();
    await button(page, "Add project").first().waitFor();
    await connectWeb();
    console.log("Connected Web and Electron.");
    await openProject(web, project);
    await submit(web, "Check the file before applying the local change.");
    await approve(web).waitFor();
    const [request] = pending();
    NodeAssert.ok(request);
    await handoff(request.thread);
    const active = await until("approval count", async () => {
      const result = await control("status");
      return result.approvals === 1 && result;
    });
    NodeAssert.ok(active.clients >= 2);
    console.log("Host reports pending work", active.running, active.approvals, active.clients);
    NodeAssert.equal((await invoke("ask")).launch, "ask");
    NodeAssert.equal((await invoke("both")).launch, "both");
    for (let iteration = 0; iteration < 4; iteration++) {
      await Promise.all([invoke("status"), invoke("status"), invoke("client-login-on")]);
      NodeAssert.equal((await manifest()).signInClient, true);
      NodeAssert.equal((await invoke("server-login-on")).signInServer, true);
      NodeAssert.equal((await invoke("client-login-off")).signInClient, false);
      NodeAssert.equal((await invoke("server-login-off")).signInServer, false);
      NodeAssert.equal((await manifest()).signInServer, false);
    }
    console.log("Sign-in preferences persisted through four full cycles during status reads.");
    await closeDesktop();
    await untouched(before);
    for (const result of await Promise.allSettled([
      checkRollback(before),
      checkReleaseDeadline(),
    ])) {
      if (result.status === "rejected") throw result.reason;
    }
    await apply("1110010");
    await untouched(before);
    const changed = await manifest();
    NodeAssert.notEqual(changed.client.directory, previous.client.directory);
    NodeAssert.equal(changed.server.directory, previous.server.directory);
    if (options["initial-client-dir"])
      NodeAssert.notEqual(changed.client.version, previous.client.version);
    await apply("0100000");
    await missing(NodePath.join(root, "Client"));
    NodeAssert.deepEqual(await shortcuts(), ["Raylane Server.lnk", "Raylane.lnk"]);
    await untouched(before);
    await approve(web).waitFor();
    await apply("1100000");
    await untouched(before);
    await openDesktop();
    await handoff(request.thread);
    NodeAssert.deepEqual(pending(), [request]);
    console.log("Client replaced, removed and reinstalled. Same pending request, PID and owner.");
    await checkApproval(request);
    await untouched(before);
    console.log("Exactly one approval recorded, restored on both surfaces.");
    await submit(web, "Inspect the next edit before continuing.");
    await approve(web).waitFor();
    const [second] = pending();
    NodeAssert.ok(second);
    await approve(page).waitFor();
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Cancel");
    await NodeAssert.rejects(apply("1100001"), /not stopped/);
    await untouched(before);
    NodeAssert.equal((await manifest()).server.directory, previous.server.directory);
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
    const deferred = await control("stop");
    NodeAssert.equal(deferred.state, "waiting");
    NodeAssert.equal(deferred.approvals, 1);
    NodeAssert.equal((await control("cancel")).state, "busy");
    await untouched(before);
    const replace = apply("1100001");
    void replace.catch(() => undefined);
    await waitForState("waiting");
    await approve(page).click();
    await replace;
    await NodeAssert.rejects(NodeFSP.access(runtime), { code: "ENOENT" });
    NodeAssert.equal(pending().length, 0);
    const installed = await manifest();
    NodeAssert.notEqual(installed.server.directory, previous.server.directory);
    if (options["initial-server-dir"])
      NodeAssert.notEqual(installed.server.version, previous.server.version);
    NodeAssert.deepEqual(installed.previousServer, previous.server);
    const backups = NodePath.join(base, "components", installed.id, "backups");
    const snapshots = await NodeFSP.readdir(backups);
    NodeAssert.equal(snapshots.length, 1);
    await NodeFSP.access(NodePath.join(backups, snapshots[0], "statev2.sqlite"));
    await checkMigration();
    const next = await control("start");
    NodeAssert.equal(next.environmentId, before.environmentId);
    NodeAssert.notEqual(next.pid, before.pid);
    console.log(
      "Server upgrade cancelled, deferred, resumed and verified.",
      next.pid,
      next.serverVersion,
    );
    await approve(web).waitFor({ state: "hidden" });
    await web.reload({ waitUntil: "domcontentloaded" });
    await replay(web).waitFor();
    await checkInteractiveWork(next);
    await closeDesktop();
    await web.close();
    await browser.close();
    browser = null;
    ui.httpServer.closeAllConnections();
    await ui.close();
    ui = null;
    // Reconnecting the open terminal panel can start a new shell. A detached
    // shell is still protected work even after both clients disconnect.
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Cancel");
    let shutdown = await control("exit");
    if (shutdown.state === "busy") {
      for (const key of [
        "running",
        "approvals",
        "questions",
        "queued",
        "background",
        "delegated",
        "scheduled",
      ])
        NodeAssert.equal(shutdown[key], 0);
      if (shutdown.terminals > 0) {
        await NodeFSP.writeFile(NodePath.join(home, "decision"), "Finish");
        const waiting = await control("exit");
        NodeAssert.equal(waiting.state, "waiting");
        NodeAssert.ok((await control("cancel")).terminals > 0);
        console.log(
          "The reconnected terminal blocked exit with no Client window. Wait and cancellation preserved it.",
        );
      }
      await NodeFSP.writeFile(NodePath.join(home, "decision"), "Interrupt");
      shutdown = await control("exit");
    }
    NodeAssert.equal(shutdown.state, "exiting");
    await apply("remove");
    await NodeAssert.rejects(NodeFSP.access(NodePath.join(root, "components.json")), {
      code: "ENOENT",
    });
    await NodeFSP.access(data);
    await NodeFSP.access(NodePath.join(base, "client/client-settings.json"));
    console.log("Uninstalled the test selection and verified both profiles survived.");
    const catalog = JSON.parse(
      await NodeFSP.readFile(NodePath.join(base, "client/connection-catalog.json"), "utf8"),
    );
    NodeAssert.ok(
      typeof catalog.encryptedCatalog === "string" && catalog.encryptedCatalog.length > 0,
    );
    await NodeFSP.rm(NodePath.join(home, "consent"));
    await apply("1100000");
    NodeAssert.notEqual((await manifest()).id, installed.id);
    const recovered = await control("start");
    NodeAssert.equal(recovered.origin, before.origin);
    NodeAssert.equal(recovered.environmentId, before.environmentId);
    NodeAssert.notEqual(recovered.ownerId, before.ownerId);
    await openDesktop();
    const row = page.locator('[data-v2-session-row$="' + request.thread + '"]');
    await row.getByRole("button").first().click();
    await replay(page).waitFor();
    await until(
      "authenticated Client after reinstall",
      async () => (await control("status")).clients >= 1,
    );
    await closeDesktop();
    await NodeFSP.writeFile(NodePath.join(home, "decision"), "Interrupt");
    NodeAssert.equal((await control("exit")).state, "exiting");
    await apply("remove");
    await missing(NodePath.join(root, "components.json"));
    console.log(
      "Fresh installation identity, retained origin, encrypted catalog and same conversation without new pairing.",
    );
  }
  finished = true;
} finally {
  try {
    await closeDesktop();
    if (browser) await browser.close();
    if (ui) {
      ui.httpServer.closeAllConnections();
      await ui.close();
    }
  } finally {
    if (!finished) {
      await NodeFSP.writeFile(NodePath.join(home, "decision"), "Interrupt");
      const status = await control("status").catch(() => null);
      if (status?.state === "waiting") await control("cancel");
      if (status) await control("exit").catch(() => null);
    }
    if (finished) await workspace.dispose();
    else console.log("Failed lab retained for diagnosis.", home);
  }
}

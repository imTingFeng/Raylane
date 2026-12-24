// @effect-diagnostics nodeBuiltinImport:off -- Disposable sibling profiles and real SQLite WAL snapshots.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import {
  type LocalImportPreview,
  type LocalImportSelection,
  type Project,
  type ProjectId,
  ProviderInstanceId,
  ProviderDriverKind,
  ServerProvider,
  LocalImportResult,
  LocalImportReview,
} from "@raylane/contracts";
import * as PluginKernel from "@raylane/plugin-kernel";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSettings from "../serverSettings.ts";
import { invokeBuiltinPluginMethod } from "./BuiltinPluginRuntime.ts";
import { runLocalImport, type LocalImportDependencies } from "./LocalWorkspaceImport.ts";
import { localProfilePaths, nativeContext, prepareProjects } from "./LocalWorkspaceSource.ts";
import { CONTROL_PLANE_PLUGIN_ID, makePluginControlPlane } from "./PluginControlPlane.ts";

const readReview = Schema.decodeUnknownSync(LocalImportReview);
const readProvider = Schema.decodeEffect(ServerProvider);
const readResult = Schema.decodeUnknownSync(LocalImportResult);
const fixture = Effect.fn("localImport.fixture")(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "raylane-import-"))),
    (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
  );
  const source = NodePath.join(root, "userdata");
  const stateDir = NodePath.join(root, "server", "userdata");
  const logsDir = NodePath.join(stateDir, "logs");
  const pluginsDir = NodePath.join(root, "server", "plugins");
  const project = NodePath.join(root, "开发 project");
  const child = NodePath.join(root, "child");
  for (const dir of [source, logsDir, pluginsDir, project, child])
    NodeFS.mkdirSync(dir, { recursive: true });
  const file = NodePath.join(source, "settings.json");
  NodeFS.writeFileSync(
    file,
    JSON.stringify({
      providerInstances: {
        codex: { driver: "codex", enabled: true, allowExtraCredits: true },
        other: {
          driver: "claudeAgent",
          displayName: "Second",
          enabled: true,
          environment: [{ name: "TOKEN", value: "PRIVATE-CANARY", sensitive: true }],
        },
        external: {
          driver: "acpRegistry",
          enabled: false,
          config: { commandPath: "discard-this-command" },
        },
      },
      providerModelPreferences: { codex: { hiddenModels: ["unused"], modelOrder: ["selected"] } },
      defaultModelSelection: { instanceId: "codex", model: "selected" },
      guestSharingEnabled: true,
    }),
  );
  const dbPath = NodePath.join(source, "statev2.sqlite");
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new NodeSqlite.DatabaseSync(dbPath)),
    (connection) =>
      Effect.sync(() => {
        if (connection.isOpen) connection.close();
      }),
  );
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY, title TEXT, workspace_root TEXT,parent_project_id TEXT,
    default_model_selection_json TEXT,default_thread_env_mode TEXT,project_icon_json TEXT,tracked_folders_json TEXT,
    pinned_at TEXT,archived_at TEXT,deleted_at TEXT,scripts_json TEXT);
    CREATE TABLE projection_threads(content TEXT); INSERT INTO projection_threads VALUES ('OLD-THREAD-CANARY');`);
  const insert = db.prepare(
    "INSERT INTO projection_projects VALUES (?, ?, ?, ?, ?, 'local',NULL,'[]',NULL,NULL,?,'discard-this-script')",
  );
  const model = JSON.stringify({ instanceId: "codex", model: "selected" });
  insert.run("parent", "Parent", project, null, model, null);
  insert.run("child", "Child", child, "parent", null, null);
  insert.run("missing", "Not present", NodePath.join(root, "absent"), null, null, null);
  insert.run("removed", "Removed", NodePath.join(root, "removed"), null, null, "deleted");
  const kernel = yield* PluginKernel.makePluginKernel();
  const cp = yield* makePluginControlPlane({
    kernel,
    stateDir,
    logsDir,
    pluginsDir,
    pluginConfigPath: NodePath.join(stateDir, "plugins.yml"),
    watchFiles: false,
  });
  const settings = yield* ServerSettings.ServerSettingsService.pipe(
    Effect.provide(ServerSettings.layerTest()),
  );
  const rows = new Map<ProjectId, Project>();
  const deps: LocalImportDependencies = {
    stateDir,
    codexHome: NodePath.join(root, ".codex"),
    settings,
    providers: Effect.succeed([]),
    projects: {
      listShells: () => Effect.sync(() => [...rows.values()]),
      create: (input) =>
        Effect.sync(() => {
          expect(input.createWorkspaceRootIfMissing).toBe(false);
          const project: Project = {
            id: input.projectId,
            title: input.title,
            workspaceRoot: input.workspaceRoot,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            deletedAt: null,
            parentProjectId: input.parentProjectId ?? null,
            defaultModelSelection: null,
            trackedFolders: input.trackedFolders ?? [],
            scripts: input.scripts ?? [],
          };
          rows.set(project.id, project);
          return project;
        }),
      update: (input) =>
        Effect.sync(() => {
          const current = rows.get(input.projectId);
          if (!current) throw new Error("Missing project");
          const next = {
            ...current,
            defaultThreadEnvMode: input.defaultThreadEnvMode ?? null,
            defaultModelSelection: input.defaultModelSelection ?? null,
            autoPull: input.autoPull ?? false,
            pinnedAt: input.pinned ? "2026-01-01T00:00:00.000Z" : null,
            archivedAt: input.archived ? "2026-01-01T00:00:00.000Z" : null,
            projectIcon: input.projectIcon ?? null,
          };
          rows.set(next.id, next);
          return next;
        }),
    },
  };
  const run = (payload: unknown, actor = "local") => runLocalImport(deps, cp, actor, payload);
  const preview = run({ action: "preview" }).pipe(
    Effect.map((value) => value as LocalImportPreview),
  );
  const initial = yield* preview;
  const selection: LocalImportSelection = {
    revision: initial.revision,
    providers: initial.providers.map((p) => ({ sourceId: p.id, targetId: null })),
    projects: initial.projects.filter((p) => p.status === "available").map((p) => p.id),
  };
  const review = (selection: LocalImportSelection) =>
    run({ action: "review", selection }).pipe(Effect.map(readReview));
  const approve = (requestId: string, selection: LocalImportSelection) =>
    run({ action: "approve", requestId, selection }).pipe(Effect.map(readResult));
  return {
    root,
    cp,
    source,
    deps,
    db,
    dbPath,
    file,
    rows,
    run,
    preview,
    initial,
    selection,
    review,
    approve,
    settings,
  };
});

describe("local workspace import", () => {
  it.effect(
    "previews committed WAL data and creates only reviewed projects and safe provider entries",
    () =>
      Effect.gen(function* () {
        const { initial, selection, review, approve, cp, settings, rows, db, dbPath, preview } =
          yield* fixture();
        const original = NodeFS.readFileSync(dbPath);
        const log = NodeFS.readFileSync(dbPath + "-wal");
        expect(initial.projectIssue).toBe(false);
        expect(initial.providerIssue).toBe(false);
        expect(initial.projects.map((p) => p.id)).toEqual(["child", "missing", "parent"]);
        expect(initial.providers.map((p) => p.status)).toEqual(["available", "setup", "disabled"]);
        const { requestId } = yield* review(selection);
        expect(rows.size).toBe(0);
        const before = yield* settings.getSettings;
        expect(before.providerInstances).toEqual({});
        const requests = yield* cp.approvals.listApprovals();
        expect(requests).toHaveLength(1);
        expect(JSON.stringify([initial, requests])).not.toMatch(/CANARY|discard-this|guestSharing/);
        const result = yield* approve(requestId, selection);
        expect(result.projects.map((p) => p.status)).toEqual(["created", "created"]);
        const [parent, child] = [...rows.values()];
        expect(child?.parentProjectId).toBe(parent?.id);
        expect(parent?.defaultModelSelection?.model).toBe("selected");
        expect(parent?.defaultThreadEnvMode).toBe("local");
        const after = yield* settings.getSettings;
        expect(after.providerInstances[ProviderInstanceId.make("codex")]?.enabled).toBe(true);
        expect(after.providerInstances[ProviderInstanceId.make("other")]?.enabled).toBe(false);
        expect(after.defaultModelSelection?.model).toBe("selected");
        expect(
          after.providerModelPreferences?.[ProviderInstanceId.make("codex")]?.modelOrder,
        ).toEqual(["selected"]);
        expect(JSON.stringify([after.providerInstances, ...rows.values()])).not.toMatch(
          /CANARY|discard-this|allowExtraCredits/,
        );
        expect(NodeFS.readFileSync(dbPath)).toEqual(original);
        expect(NodeFS.readFileSync(dbPath + "-wal")).toEqual(log);
        expect(db.prepare("SELECT count(*) AS count FROM projection_threads").get()?.count).toBe(1);
        expect(yield* Effect.isFailure(approve(requestId, selection))).toBe(true);
        const next = yield* preview;
        const repeated = {
          ...selection,
          revision: next.revision,
          providers: next.providers.map((p) => ({ sourceId: p.id, targetId: p.id })),
        };
        const retry = yield* review(repeated);
        expect((yield* approve(retry.requestId, repeated)).projects.map((p) => p.status)).toEqual([
          "existing",
          "existing",
        ]);
        expect(rows.size).toBe(2);
      }),
  );
  it.effect("does not grant authority to an unpaired client or an MCP invocation", () =>
    Effect.gen(function* () {
      const { deps, cp, rows } = yield* fixture();
      const args = {
        kernel: cp.kernel,
        controlPlane: cp,
        targetStateDir: deps.stateDir,
        pluginId: CONTROL_PLANE_PLUGIN_ID,
        method: "localWorkspaceImport",
        payload: { action: "preview" },
        hostActorId: "session",
      };
      expect(yield* Effect.isFailure(invokeBuiltinPluginMethod(args))).toBe(true);
      expect(
        yield* Effect.isFailure(
          invokeBuiltinPluginMethod({ ...args, localImport: deps, callerKind: "mcp" }),
        ),
      ).toBe(true);
      expect(
        yield* Effect.isFailure(
          invokeBuiltinPluginMethod({
            ...args,
            localImport: deps,
            payload: { action: "preview", filePath: "not-allowed" },
          }),
        ),
      ).toBe(true);
      expect(yield* cp.approvals.listApprovals()).toHaveLength(0);
      expect(rows.size).toBe(0);
    }),
  );
  it.effect("binds approval to the originating session, selection, source and deadline", () =>
    Effect.gen(function* () {
      const { selection, review, approve, run, cp, rows, settings, db } = yield* fixture();
      const { requestId } = yield* review(selection);
      expect(
        yield* Effect.isFailure(run({ action: "approve", selection, requestId }, "another-client")),
      ).toBe(true);
      expect(
        yield* Effect.isFailure(
          cp.resolveApproval({
            requestId,
            actor: { kind: "host-client", actorId: "local" },
            decision: "approve",
          }),
        ),
      ).toBe(true);
      expect(yield* Effect.isFailure(approve(requestId, { ...selection, projects: [] }))).toBe(
        true,
      );
      yield* run({ action: "reject", requestId });
      expect(yield* Effect.isFailure(approve(requestId, selection))).toBe(true);
      const expiring = yield* review(selection);
      yield* TestClock.adjust("11 minutes");
      expect(yield* Effect.isFailure(approve(expiring.requestId, selection))).toBe(true);
      const stale = yield* review(selection);
      db.exec("UPDATE projection_projects SET title='Changed' WHERE project_id='parent'");
      expect(yield* Effect.isFailure(approve(stale.requestId, selection))).toBe(true);
      expect(rows.size).toBe(0);
      expect((yield* settings.getSettings).providerInstances).toEqual({});
    }),
  );
  it.effect(
    "supports projects alone on a closed database without creating sidecars or changing settings",
    () =>
      Effect.gen(function* () {
        const {
          source,
          root,
          db,
          dbPath,
          preview,
          file,
          selection,
          settings,
          review,
          approve,
          rows,
        } = yield* fixture();
        db.close();
        NodeFS.writeFileSync(file, "invalid JSON");
        const previous = NodeFS.readdirSync(source);
        const next = yield* preview;
        expect(next.providerIssue).toBe(true);
        const pick = { ...selection, revision: next.revision, providers: [] };
        const { requestId } = yield* review(pick);
        yield* approve(requestId, pick);
        expect(rows.size).toBe(2);
        expect([...rows.values()][0]?.defaultModelSelection).toBeNull();
        expect((yield* settings.getSettings).providerInstances).toEqual({});
        expect(NodeFS.readdirSync(source)).toEqual(previous);
        expect(NodeFS.existsSync(dbPath + "-wal")).toBe(false);
        expect(NodeFS.existsSync(NodePath.join(root, "absent"))).toBe(false);
        expect(() => localProfilePaths(source)).toThrow();
        expect(() => prepareProjects(NodePath.join(root, "bad"), root, [])).toThrow();
      }),
  );
  it.effect("allows a provider-only selection and leaves projects untouched", () =>
    Effect.gen(function* () {
      const { selection, review, approve, rows, settings } = yield* fixture();
      const pick = { ...selection, projects: [], providers: selection.providers.slice(0, 1) };
      const { requestId } = yield* review(pick);
      yield* approve(requestId, pick);
      expect(Object.keys((yield* settings.getSettings).providerInstances)).toEqual(["codex"]);
      expect(rows.size).toBe(0);
    }),
  );
  it.effect("reads current project overrides, not stale SQLite defaults or scripts", () =>
    Effect.gen(function* () {
      const { file, root, db, selection, preview, review, approve, rows, deps } = yield* fixture();
      const tracked = NodePath.join(root, "tracked");
      NodeFS.mkdirSync(tracked);
      db.prepare(
        "UPDATE projection_projects SET pinned_at='now', project_icon_json=?, tracked_folders_json=? WHERE project_id='parent'",
      ).run(
        JSON.stringify({ kind: "emoji", emoji: "🧭" }),
        JSON.stringify([
          { path: tracked, name: "Included" },
          { path: NodePath.join(root, "missing"), name: "Missing" },
          { path: tracked, name: "Scan", discovered: true },
        ]),
      );
      const profile = {
        providerInstances: {
          codex: {
            driver: "codex",
            enabled: true,
            config: {
              setupMode: "existing",
              binaryPath: "codex",
              homePath: "",
              launchArgs: "",
              shadowHomePath: "",
            },
          },
        },
        projectSettingsFolded: true,
        projectSettingsOverrides: {
          parent: {
            defaultModelSelection: { instanceId: "codex", model: "current-model" },
            defaultThreadEnvMode: "worktree",
            defaultAutoPull: true,
            defaultProjectScripts: [{ command: "PRIVATE-CANARY" }],
          },
          child: { defaultModelSelection: null },
        },
      };
      NodeFS.writeFileSync(file, "// Supported inline comment\n" + JSON.stringify(profile));
      const now = yield* preview;
      expect(now.providers[0]).toMatchObject({ status: "available", context: "native" });
      expect(now.projects.find((p) => p.id === "parent")).toMatchObject({
        folders: 1,
        skippedFolders: 1,
      });
      const pick = {
        ...selection,
        revision: now.revision,
        providers: selection.providers.slice(0, 1),
      };
      const { requestId } = yield* review(pick);
      yield* approve(requestId, pick);
      const [parent, child] = [...rows.values()];
      expect(parent).toMatchObject({
        autoPull: false,
        defaultModelSelection: { model: "current-model" },
        defaultThreadEnvMode: "worktree",
        projectIcon: { kind: "emoji", emoji: "🧭" },
        trackedFolders: [{ path: tracked, name: "Included" }],
        scripts: [],
      });
      expect(parent?.pinnedAt).toBeTruthy();
      expect(child?.defaultModelSelection).toBeNull();
      expect(child?.defaultThreadEnvMode).toBeNull();
      const audit = NodeFS.readFileSync(
        NodePath.join(deps.stateDir, "logs", "control-plane-audit.jsonl"),
        "utf8",
      );
      expect(audit).toContain(requestId);
      expect(audit).not.toMatch(/PRIVATE-CANARY|current-model|Included/);
    }),
  );

  it.effect(
    "refuses unsupported schemas and aliased profile files while permitting independent categories",
    () =>
      Effect.gen(function* () {
        const { root, db, preview, file, source, deps } = yield* fixture();
        db.exec("ALTER TABLE projection_projects RENAME TO unsupported");
        expect((yield* preview).projectIssue).toBe(true);
        expect((yield* preview).providers.length).toBe(3);
        NodeFS.linkSync(file, NodePath.join(root, "alias.json"));
        expect((yield* preview).providerIssue).toBe(true);
        db.close();
        const moved = NodePath.join(root, "saved-userdata");
        NodeFS.renameSync(source, moved);
        expect(yield* Effect.isFailure(preview)).toBe(true);
        NodeFS.symlinkSync(deps.stateDir, source, NodePath.sep === "\\" ? "junction" : "dir");
        expect(yield* Effect.isFailure(preview)).toBe(true);
      }),
  );

  it.effect(
    "requires conflict mapping, preserves an existing account and retries the unfinished child",
    () =>
      Effect.gen(function* () {
        const { settings, rows, preview, review, approve, selection } = yield* fixture();
        const id = ProviderInstanceId.make("current");
        const instance = {
          driver: ProviderDriverKind.make("codex"),
          displayName: "codex",
          enabled: true,
          config: { homePath: "existing-home" },
        };
        yield* settings.updateProviderInstance({ operation: "create", instanceId: id, instance });
        const now = yield* preview;
        expect(now.providers[0]?.status).toBe("conflict");
        const first = {
          ...selection,
          revision: now.revision,
          projects: selection.projects.filter((p) => p === "parent"),
        };
        expect(yield* Effect.isFailure(review(first))).toBe(true);
        const mapped = {
          ...first,
          providers: [{ sourceId: ProviderInstanceId.make("codex"), targetId: id }],
        };
        const { requestId } = yield* review(mapped);
        yield* approve(requestId, mapped);
        const parent = [...rows.values()][0];
        expect(parent?.defaultModelSelection?.instanceId).toBe(id);
        expect((yield* settings.getSettings).providerInstances[id]).toEqual(instance);
        const again = yield* preview;
        const retry = { ...mapped, revision: again.revision, projects: selection.projects };
        const another = yield* review(retry);
        const result = yield* approve(another.requestId, retry);
        expect(result.projects.map((p) => p.status)).toEqual(["existing", "created"]);
        expect([...rows.values()][1]?.parentProjectId).toBe(parent?.id);
        expect(rows.size).toBe(2);
      }),
  );

  it.effect(
    "distinguishes native summary presence from the provider skill count and shadow homes",
    () =>
      Effect.gen(function* () {
        const { deps, root } = yield* fixture();
        const folder = NodePath.join(deps.codexHome, "memories");
        NodeFS.mkdirSync(folder, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(folder, "memory_summary.md"), "PRIVATE-CANARY");
        const live = yield* readProvider({
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-01-01T00:00:00.000Z",
          models: [],
          skills: [],
        });
        expect(nativeContext(live, live, deps.codexHome)).toEqual({
          memorySummary: true,
          skillCount: 0,
          shadowProfile: false,
        });
        expect(
          nativeContext(
            {
              ...live,
              runtimePaths: {
                homePath: deps.codexHome,
                shadowHomePath: NodePath.join(root, "separate"),
              },
            },
            live,
            deps.codexHome,
          ),
        ).toEqual({ memorySummary: false, skillCount: 0, shadowProfile: true });
      }),
  );
});

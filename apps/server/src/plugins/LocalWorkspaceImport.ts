// @effect-diagnostics nodeBuiltinImport:off -- Bind approvals to the authenticated local session.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  LocalImportRequest,
  LocalImportResult,
  ProjectId,
  ProviderInstanceId,
  resolveProviderInstanceEnabled,
  isUnconfiguredDefaultInstanceEnabled,
  type LocalImportItemResult,
  type LocalImportPreview,
  type LocalImportSelection,
  type ModelSelection,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@raylane/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ProjectService } from "../project/ProjectService.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import {
  CONTROL_PLANE_PLUGIN_ID,
  ControlPlaneError,
  type PluginControlPlaneService,
  type HostMutationExecutor,
} from "./PluginControlPlane.ts";
import {
  digest,
  localProfilePaths,
  nativeContext,
  prepareProjects,
  prepareProviders,
  projectPathKey,
  readProfileSettings,
  redactSettings,
} from "./LocalWorkspaceSource.ts";

export interface LocalImportDependencies {
  readonly projects: Pick<ProjectService["Service"], "listShells" | "create" | "update">;
  readonly settings: Pick<
    ServerSettingsService["Service"],
    "getSettings" | "updateProviderInstance" | "updateSettings"
  >;
  readonly providers: Effect.Effect<ReadonlyArray<ServerProvider>>;
  readonly stateDir: string;
  readonly codexHome: string;
}
const failure = (message: string) => new ControlPlaneError({ code: "invalid_config", message });
const stale = () =>
  new ControlPlaneError({
    code: "stale_config",
    message: "The approved selection or local data changed. Preview the import again.",
  });

const inspect = Effect.fn("LocalWorkspaceImport.inspect")(function* (
  deps: LocalImportDependencies,
) {
  const paths = yield* Effect.try({
    try: () => localProfilePaths(deps.stateDir),
    catch: () => failure("No separate local Raylane profile was found. Check the Server computer."),
  });
  const [current, projects] = yield* Effect.all([
    deps.settings.getSettings.pipe(Effect.map(redactSettings)),
    deps.projects.listShells(),
  ]).pipe(Effect.mapError(() => failure("Unable to read the current Server configuration.")));
  const profile = yield* Effect.try({
    try: () => readProfileSettings(paths.source),
    catch: () => failure("Cannot read local settings."),
  }).pipe(Effect.orElseSucceed(() => null));
  const sourceProviders = yield* Effect.try({
    try: () => profile && prepareProviders(profile, current),
    catch: () => failure("Cannot read local providers."),
  }).pipe(Effect.orElseSucceed(() => null));
  const sourceProjects = yield* Effect.try({
    try: () => prepareProjects(paths.source, paths.scratch, projects, profile),
    catch: () => failure("Cannot read local projects."),
  }).pipe(Effect.orElseSucceed(() => null));
  const revision = digest({
    paths,
    sourceProviders,
    sourceProjects,
    target: current.providerInstances,
    model: current.defaultModelSelection,
    prefs: current.providerModelPreferences,
  });
  const preview: LocalImportPreview = {
    source: paths.source,
    destination: paths.destination,
    revision,
    providerIssue: !sourceProviders,
    projectIssue: !sourceProjects,
    providers: (sourceProviders ?? []).map((p) => p.preview),
    projects: (sourceProjects ?? []).map((p) => p.preview),
  };
  return { current, preview, providers: sourceProviders ?? [], projects: sourceProjects ?? [] };
});
type Snapshot = Effect.Success<ReturnType<typeof inspect>>;

function validate(snapshot: Snapshot, selection: LocalImportSelection) {
  if (selection.revision !== snapshot.preview.revision) return false;
  const ids = new Set(selection.projects);
  if (
    ids.size !== selection.projects.length ||
    selection.projects.length + selection.providers.length === 0
  )
    return false;
  const projects = new Map(snapshot.projects.map((p) => [p.preview.id, p]));
  for (const id of ids) {
    const row = projects.get(id);
    if (!row || row.preview.status === "missing") return false;
    const parent = row.preview.parent;
    if (!row.matched && parent && !projects.get(parent)?.matched && !ids.has(parent)) return false;
  }
  const seen = new Set<string>();
  const targets = new Set<string>();
  for (const { sourceId, targetId } of selection.providers) {
    const row = snapshot.providers.find((p) => p.preview.id === sourceId);
    if (!row || seen.has(sourceId) || targets.has(targetId ?? sourceId)) return false;
    if (
      targetId
        ? !row.preview.targets.some((t) => t.id === targetId)
        : row.preview.status === "existing" || row.preview.status === "conflict"
    )
      return false;
    seen.add(sourceId);
    targets.add(targetId ?? sourceId);
  }
  return true;
}

function modelPatch(
  current: ServerSettings,
  row: Snapshot["providers"][number],
  id: ProviderInstanceId,
  enabled: boolean,
): ServerSettingsPatch {
  const prefs = current.providerModelPreferences ?? {};
  return {
    ...(enabled &&
      row.selection &&
      !current.defaultModelSelection && {
        defaultModelSelection: { ...row.selection, instanceId: id },
      }),
    ...(row.prefs &&
      !Object.hasOwn(prefs, id) && { providerModelPreferences: { ...prefs, [id]: row.prefs } }),
  };
}

const apply = Effect.fn("LocalWorkspaceImport.apply")(function* (
  deps: LocalImportDependencies,
  snapshot: Snapshot,
  selection: LocalImportSelection,
  requestId: string,
) {
  const providers: LocalImportItemResult[] = [];
  const projects: LocalImportItemResult[] = [];
  const mapped = new Map<ProviderInstanceId, ProviderInstanceId>();
  let current = snapshot.current;
  for (const row of snapshot.providers) {
    const id = row.preview.id;
    const decision = selection.providers.find((p) => p.sourceId === id);
    if (!decision) {
      if (
        row.preview.status === "existing" &&
        resolveProviderInstanceEnabled(current.providerInstances[id]!)
      )
        mapped.set(id, id);
      continue;
    }
    const target = decision.targetId ?? id;
    const enabled = decision.targetId
      ? resolveProviderInstanceEnabled(current.providerInstances[target]!)
      : row.candidate.enabled === true;
    const patch = modelPatch(current, row, target, enabled);
    const change = decision.targetId
      ? Object.keys(patch).length
        ? deps.settings.updateSettings(patch)
        : Effect.succeed(current)
      : deps.settings.updateProviderInstance(
          { operation: "create", instanceId: id, instance: row.candidate },
          patch,
        );
    const updated = yield* change.pipe(Effect.map(redactSettings), Effect.option);
    if (updated._tag === "None") {
      providers.push({ id, status: "failed", reason: "conflict" });
      continue;
    }
    current = updated.value;
    if (enabled) mapped.set(id, target);
    const status =
      decision.targetId && !enabled
        ? "disabled"
        : decision.targetId
          ? "existing"
          : row.preview.status === "disabled"
            ? "disabled"
            : !enabled
              ? "setup"
              : "created";
    providers.push({ id, targetId: target, status });
  }
  const registry = yield* deps.providers;
  for (const [index, provider] of providers.entries()) {
    if (provider.status !== "created" && provider.status !== "existing") continue;
    const live = registry.find((i) => i.instanceId === provider.targetId);
    const readiness =
      !live || !live.installed || live.status === "error" || live.availability === "unavailable"
        ? { status: "setup" as const, reason: "unavailable" as const }
        : live.status === "disabled"
          ? { status: "disabled" as const }
          : live.auth.status === "unauthenticated"
            ? { status: "setup" as const, reason: "auth" as const }
            : {};
    providers[index] = {
      ...provider,
      ...readiness,
      ...(live && nativeContext(live, current.providerInstances[live.instanceId], deps.codexHome)),
    };
  }
  const projectIds = new Map<ProjectId, ProjectId>();
  const roots = new Map<string, ProjectId>();
  for (const row of snapshot.projects) {
    if (row.matched) {
      projectIds.set(row.preview.id, row.matched);
      roots.set(projectPathKey(row.preview.root), row.matched);
    }
  }
  const localModel = (model: ModelSelection | null) => {
    if (!model || snapshot.preview.providerIssue) return null;
    const target = mapped.get(model.instanceId);
    if (target) return { ...model, instanceId: target };
    const id = model.instanceId;
    if (snapshot.providers.some((row) => row.preview.id === id)) return null;
    const config = current.providerInstances[id];
    return isUnconfiguredDefaultInstanceEnabled(id) &&
      (!config || (config.driver === String(id) && resolveProviderInstanceEnabled(config)))
      ? model
      : null;
  };
  const selected = new Set(selection.projects);
  const ordered = snapshot.projects
    .filter((p) => selected.has(p.preview.id))
    .sort((a, b) => Number(!!a.preview.parent) - Number(!!b.preview.parent));
  for (const row of ordered) {
    const { id, title, root, parent } = row.preview;
    const path = projectPathKey(root);
    const existing = roots.get(path);
    if (existing) {
      projectIds.set(id, existing);
      projects.push({ id, targetId: existing, status: "existing" });
      continue;
    }
    const parentProjectId = parent ? projectIds.get(parent) : null;
    if (parent && !parentProjectId) {
      projects.push({ id, status: "skipped", reason: "parent" });
      continue;
    }
    const target = ProjectId.make(digest([requestId, id]).slice(0, 32));
    const command = "local-import:" + requestId + ":" + target;
    const model = localModel(row.model);
    const created = yield* deps.projects
      .create({
        commandId: CommandId.make(command),
        projectId: target,
        title,
        workspaceRoot: root,
        createWorkspaceRootIfMissing: false,
        trackedFolders: row.tracked,
        scripts: [],
        parentProjectId: parentProjectId ?? null,
      })
      .pipe(Effect.option);
    if (created._tag === "None") {
      projects.push({ id, status: "failed", reason: "invalid" });
      continue;
    }
    projectIds.set(id, target);
    roots.set(path, target);
    const patched = yield* deps.projects
      .update({
        commandId: CommandId.make(command + ":metadata"),
        projectId: target,
        autoPull: false,
        ...(model && { defaultModelSelection: model }),
        ...(row.mode && { defaultThreadEnvMode: row.mode }),
        ...(row.icon && { projectIcon: row.icon }),
        ...(row.pinned && { pinned: true }),
        ...(row.archived && { archived: true }),
      })
      .pipe(Effect.option);
    if (patched._tag === "None") {
      projects.push({ id, targetId: target, status: "failed", reason: "incomplete" });
      continue;
    }
    projects.push({
      id,
      targetId: target,
      status: "created",
      ...(!model && row.model && { reason: "provider" as const }),
    });
  }
  return { providers, projects } satisfies LocalImportResult;
});

const decodeRequest = Schema.decodeUnknownEffect(LocalImportRequest);
export const runLocalImport = Effect.fn("LocalWorkspaceImport.run")(function* (
  deps: LocalImportDependencies,
  plane: PluginControlPlaneService,
  actorId: string,
  payload: unknown,
) {
  const request = yield* decodeRequest(payload, {
    onExcessProperty: "error",
  }).pipe(Effect.mapError(() => failure("Invalid import request.")));
  if (request.action === "preview") return (yield* inspect(deps)).preview;
  if (request.action === "review") {
    const snapshot = yield* inspect(deps);
    const selection = request.selection;
    if (!validate(snapshot, selection)) return yield* stale();
    const counts = { providers: selection.providers.length, projects: selection.projects.length };
    const approval = yield* plane.createHostApproval({
      kind: "config-sync",
      targetId: CONTROL_PLANE_PLUGIN_ID,
      reasons: ["local-project-provider-import"],
      summary: `Import ${counts.providers} providers and ${counts.projects} projects from local Raylane`,
      requestedBy: {
        kind: "local-client",
        sessionHash: NodeCrypto.createHash("sha256").update(actorId).digest("hex"),
      },
      diffPreview: { before: null, after: counts },
      mutation: {
        kind: "config-sync",
        action: "import_local",
        payload: { fingerprint: digest(selection) },
      },
    });
    return { requestId: approval.requestId, expiresAt: approval.expiresAt };
  }
  const result = yield* plane.resolveApproval({
    requestId: request.requestId,
    decision: request.action,
    actor: { kind: "host-client", actorId },
    localImportExecutor: Effect.fn("LocalWorkspaceImport.execute")(function* ({
      mutation,
    }: Parameters<HostMutationExecutor>[0]) {
      if (
        request.action !== "approve" ||
        mutation.kind !== "config-sync" ||
        mutation.action !== "import_local" ||
        mutation.payload.fingerprint !== digest(request.selection)
      )
        return yield* stale();
      const snapshot = yield* inspect(deps);
      if (!validate(snapshot, request.selection)) return yield* stale();
      return yield* apply(deps, snapshot, request.selection, request.requestId);
    }),
  });
  return result.hostResult ?? null;
});

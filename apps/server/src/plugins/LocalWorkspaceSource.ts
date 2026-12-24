// @effect-diagnostics nodeBuiltinImport:off -- A bounded read-only view of the sibling Windows profile.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";
import {
  ModelSelection,
  StoredProjectIcon,
  ProjectId,
  ProjectTrackedFolders,
  ServerSettings,
  ThreadEnvMode,
  TrimmedNonEmptyString,
  resolveProviderInstanceEnabled,
  type ServerProvider,
  type OrchestrationProjectShell,
  type LocalImportPreview,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@raylane/contracts";
import { findPlaintextSecretViolation } from "@raylane/plugin-kernel";
import {
  sanitizeProviderConfigForExport,
  sanitizePortableValue,
} from "@raylane/shared/portableConfigSync";
import { fromLenientJson } from "@raylane/shared/schemaJson";
import * as Schema from "effect/Schema";
import { redactServerSettingsForClient } from "../serverSettings.ts";

export const digest = (value: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = (path: string) => (NodePath.sep === "\\" ? path.toLowerCase() : path);
const local = (path: string) =>
  NodePath.isAbsolute(path) &&
  !/^[\\/]{2}/u.test(path) &&
  (NodePath.sep !== "\\" || /^[A-Za-z]:[\\/]/u.test(path));

function plainPath(path: string, file = false) {
  const stat = NodeFS.lstatSync(path);
  if (
    (file ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()) ||
    key(NodeFS.realpathSync.native(path)) !== key(path)
  )
    throw new Error("Unsafe local profile path.");
  return stat;
}

export function localProfilePaths(stateDir: string) {
  const destination = NodePath.resolve(stateDir);
  const parent = NodePath.dirname(NodePath.dirname(destination));
  const source = NodePath.join(parent, "userdata");
  if (
    !local(destination) ||
    key(destination) !== key(NodePath.join(parent, "server", "userdata"))
  ) {
    throw new Error("The target is not an independent Server profile.");
  }
  plainPath(parent);
  const target = plainPath(destination);
  const original = plainPath(source);
  if (original.dev === target.dev && original.ino === target.ino)
    throw new Error("The profiles overlap.");
  return { source, destination, scratch: NodePath.join(parent, "scratch") };
}

function realDirectory(path: string) {
  if (!local(path)) return undefined;
  try {
    const resolved = NodeFS.realpathSync.native(path);
    return local(resolved) && NodeFS.statSync(resolved).isDirectory() ? resolved : undefined;
  } catch {
    return undefined;
  }
}
export const projectPathKey = (path: string) => key(realDirectory(path) ?? NodePath.resolve(path));

const ProjectRow = Schema.Struct({
  id: ProjectId,
  title: TrimmedNonEmptyString,
  root: TrimmedNonEmptyString,
  parent: Schema.NullOr(ProjectId),
  model: Schema.NullOr(Schema.fromJsonString(Schema.NullOr(ModelSelection))),
  mode: Schema.NullOr(ThreadEnvMode),
  icon: Schema.NullOr(Schema.fromJsonString(Schema.NullOr(StoredProjectIcon))),
  tracked: Schema.NullOr(Schema.fromJsonString(ProjectTrackedFolders)),
  pinned: Schema.Int,
  archived: Schema.Int,
});
const decodeProject = Schema.decodeUnknownSync(ProjectRow);

function readProjects(source: string) {
  const path = NodePath.join(source, "statev2.sqlite");
  const stat = plainPath(path, true);
  const wal = path + "-wal";
  const active = NodeFS.existsSync(wal);
  if (active) {
    plainPath(wal, true);
    plainPath(path + "-shm", true);
  }
  if (NodeFS.existsSync(path + "-journal")) throw new Error("Source database is busy.");
  // A normal read-only SQLite connection may create sidecars on a closed WAL database.
  // immutable skips the WAL entirely, so only use it when there is no WAL to read.
  const url = NodeURL.pathToFileURL(path);
  url.searchParams.set("mode", "ro");
  if (!active) url.searchParams.set("immutable", "1");
  const db = new NodeSqlite.DatabaseSync(url.href, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projection_projects' AND sql LIKE 'CREATE TABLE%'",
        )
        .get()
    ) {
      throw new Error("Unsupported project database.");
    }
    const rows = db
      .prepare(`
      SELECT project_id AS id, title, workspace_root AS root, parent_project_id AS parent,
        default_model_selection_json AS model, default_thread_env_mode AS mode,
        project_icon_json AS icon, tracked_folders_json AS tracked,
        pinned_at IS NOT NULL AS pinned, archived_at IS NOT NULL AS archived
      FROM projection_projects WHERE deleted_at IS NULL ORDER BY project_id LIMIT 2001
    `)
      .all();
    if (rows.length > 2000) throw new Error("Too many projects to preview.");
    if (!active && (NodeFS.existsSync(wal) || NodeFS.statSync(path).mtimeMs !== stat.mtimeMs)) {
      throw new Error("The source changed while opening the database.");
    }
    return rows.map((row) => decodeProject(row));
  } finally {
    db.close();
  }
}

type ProjectPreview = LocalImportPreview["projects"][number];
const decodeOverrides = Schema.decodeUnknownSync(
  Schema.Record(
    ProjectId,
    Schema.Struct({
      defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
      defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
    }),
  ),
);

export function prepareProjects(
  source: string,
  scratch: string,
  current: ReadonlyArray<OrchestrationProjectShell>,
  settings?: ReturnType<typeof readProfileSettings> | null,
) {
  const existing = new Map(current.map((p) => [projectPathKey(p.workspaceRoot), p.id]));
  const overrides = decodeOverrides(settings?.projectSettingsOverrides ?? {});
  return readProjects(source).map(
    ({ id, title, root, parent, model, mode, icon, pinned, archived, tracked }) => {
      const actual = realDirectory(root);
      const matched = actual ? existing.get(key(actual)) : undefined;
      const temporary =
        actual &&
        (key(actual) === key(scratch) || key(actual).startsWith(key(scratch + NodePath.sep)));
      const status: ProjectPreview["status"] = !actual
        ? "missing"
        : matched
          ? "existing"
          : temporary
            ? "scratch"
            : archived
              ? "archived"
              : "available";
      const folders = (tracked ?? []).filter((folder) => !folder.discovered);
      const paths = new Set([key(actual ?? root)]);
      const valid = folders.flatMap(({ path, name }) => {
        const canonical = realDirectory(path);
        if (!canonical || paths.has(key(canonical))) return [];
        paths.add(key(canonical));
        return [{ name, path: canonical }];
      });
      const preview: ProjectPreview = {
        id,
        title,
        root: actual ?? root,
        parent,
        status,
        folders: valid.length,
        skippedFolders: folders.length - valid.length,
      };
      const override = overrides[id];
      const folded = settings?.projectSettingsFolded === true;
      const selection = override?.defaultModelSelection;
      return {
        preview,
        matched,
        model: safeModel(selection === undefined ? (folded ? null : model) : selection),
        mode: override?.defaultThreadEnvMode ?? (folded ? null : mode),
        icon,
        pinned: !!pinned,
        archived: !!archived,
        tracked: valid,
      };
    },
  );
}

const decodeModel = Schema.decodeUnknownSync(ModelSelection);
const decodeSettings = Schema.decodeUnknownSync(ServerSettings);
function safeModel(input: ModelSelection | null) {
  if (!input || findPlaintextSecretViolation(input)) return null;
  const { value } = sanitizePortableValue(input);
  return decodeModel(value);
}

export const redactSettings = (settings: ServerSettings) =>
  redactServerSettingsForClient(settings, { secretReferences: false, httpUsageLimitSources: true });

const parseProfile = Schema.decodeUnknownSync(
  fromLenientJson(
    Schema.Struct({
      providerInstances: Schema.optionalKey(Schema.Unknown),
      providerModelPreferences: Schema.optionalKey(Schema.Unknown),
      defaultModelSelection: Schema.optionalKey(Schema.Unknown),
      projectSettingsOverrides: Schema.optionalKey(Schema.Unknown),
      projectSettingsFolded: Schema.optionalKey(Schema.Unknown),
    }),
  ),
);
export function readProfileSettings(source: string) {
  const path = NodePath.join(source, "settings.json");
  if (plainPath(path, true).size > 8 * 1024 * 1024)
    throw new Error("The settings file exceeds the import limit.");
  return parseProfile(NodeFS.readFileSync(path, "utf8").replace(/^\uFEFF/u, ""));
}
function readProviders(raw: ReturnType<typeof readProfileSettings>) {
  const { providerInstances, providerModelPreferences, defaultModelSelection } = raw;
  const settings = redactSettings(
    decodeSettings({
      ...(providerInstances !== undefined && { providerInstances }),
      ...(providerModelPreferences !== undefined && { providerModelPreferences }),
      ...(defaultModelSelection !== undefined && { defaultModelSelection }),
    }),
  );
  if (Object.keys(settings.providerInstances).length > 256)
    throw new Error("Too many providers to preview.");
  return settings;
}
type ProviderPreview = LocalImportPreview["providers"][number];
const nativeDriver = (instance: ProviderInstanceConfig) =>
  instance.driver === "codex" || instance.driver === "claudeAgent";

function portableInstance(instance: ProviderInstanceConfig) {
  const { driver, displayName, accentColor, config, environment } = instance;
  // Explicit CLI defaults are equivalent to an empty direct profile. Discard them
  // along with all custom launch settings, but only the latter need manual setup.
  const plainConfig = config !== null && typeof config === "object" && !Array.isArray(config);
  const options = plainConfig
    ? Object.entries(config).filter(([name, value]) => {
        if (name === "enabled") return typeof value !== "boolean";
        if (!nativeDriver(instance)) return true;
        if (name === "binaryPath")
          return value !== (driver === "codex" ? "codex" : "claude") && value !== "";
        if (name === "setupMode" && value === "existing") return false;
        return !["homePath", "shadowHomePath", "launchArgs"].includes(name) || value !== "";
      })
    : [];
  const safe = sanitizeProviderConfigForExport(Object.fromEntries(options));
  const allowed = Object.fromEntries(
    Object.entries(safe.safeConfig ?? {}).filter(
      ([name]) => !["baseUrl", "apiBaseUrl", "approvalMode"].includes(name),
    ),
  );
  const specific = Boolean(
    (config !== undefined && !plainConfig) ||
    environment?.length ||
    safe.strippedCount ||
    Object.keys(allowed).length !== Object.keys(safe.safeConfig ?? {}).length,
  );
  const setup = specific || !nativeDriver(instance);
  const disabled = !resolveProviderInstanceEnabled(instance);
  const candidate: ProviderInstanceConfig = {
    driver,
    enabled: !disabled && !setup,
    ...(displayName && { displayName }),
    ...(accentColor && { accentColor }),
    ...(Object.keys(allowed).length > 0 && { config: allowed }),
  };
  if (findPlaintextSecretViolation(candidate)) throw new Error("Unsafe provider template.");
  return { candidate, disabled, setup, specific };
}

/** Only report native discovery. The provider decides when to load memory or skill content. */
export function nativeContext(
  provider: ServerProvider,
  config: ProviderInstanceConfig | undefined,
  codexHome: string,
) {
  const skills =
    provider.catalogDigest && !provider.skills.length ? {} : { skillCount: provider.skills.length };
  if (provider.driver !== "codex") return skills;
  const paths =
    provider.runtimePaths ??
    (config && !portableInstance(config).specific
      ? { homePath: codexHome, shadowHomePath: null }
      : undefined);
  if (!paths) return skills;
  const home = paths.shadowHomePath ?? paths.homePath;
  if (!local(home)) return skills;
  const profile = { ...skills, shadowProfile: !!paths.shadowHomePath };
  try {
    const file = NodePath.join(home, "memories", "memory_summary.md");
    return {
      ...profile,
      memorySummary: NodeFS.statSync(file, { throwIfNoEntry: false })?.isFile() === true,
    };
  } catch {
    return profile;
  }
}

export function prepareProviders(
  source: ReturnType<typeof readProfileSettings>,
  current: ServerSettings,
) {
  const settings = readProviders(source);
  const target = Object.entries(current.providerInstances);
  const model = safeModel(settings.defaultModelSelection);
  return Object.entries(settings.providerInstances).map(([name, instance]) => {
    const id = name as ProviderInstanceId;
    const { candidate, disabled, setup, specific } = portableInstance(instance);
    const label = instance.displayName ?? id;
    const targets = target
      .filter(([, value]) => value.driver === instance.driver)
      .map(([targetId, value]) => ({
        id: targetId as ProviderInstanceId,
        label: value.displayName ?? targetId,
      }));
    const sameId = targets.find((t) => t.id === id && t.label === label);
    const conflict =
      Object.hasOwn(current.providerInstances, id) || targets.some((t) => t.label === label);
    const status: ProviderPreview["status"] = sameId
      ? "existing"
      : conflict
        ? "conflict"
        : disabled
          ? "disabled"
          : setup
            ? "setup"
            : "available";
    const selection = model?.instanceId === id ? model : undefined;
    const prefs = settings.providerModelPreferences?.[id];
    const preview: ProviderPreview = {
      id,
      driver: instance.driver,
      label,
      status,
      targets,
      context: specific ? "separate" : nativeDriver(instance) ? "native" : "unknown",
      ...(selection && { defaultModel: selection.model }),
    };
    return {
      preview,
      candidate,
      selection,
      prefs: prefs && !findPlaintextSecretViolation(prefs) ? prefs : undefined,
    };
  });
}

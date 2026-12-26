import { WS_METHODS, type EnvironmentId } from "@raylane/contracts";
import { errorDisplayMessage } from "@raylane/client-runtime/errors";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  FolderOpenIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { m } from "../../i18n/messages";
import { readLocalApi } from "../../localApi";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { LegacyMigrationReview } from "./LegacyMigrationReview";

export type LegacyCategory =
  | "settings"
  | "keybindings"
  | "themes"
  | "stateDb"
  | "attachments"
  | "usageDb"
  | "secrets"
  | "providerAuth"
  | "acpRuntime"
  | "antigravitySessions";

export interface LegacyScanCategory {
  readonly category: LegacyCategory;
  readonly available: boolean;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly detail: string;
}

export interface LegacyScanSource {
  readonly brand: "cobyte" | "bytedock" | "t3-plus" | "t3" | "custom";
  readonly baseDir: string;
  readonly userdataDir: string;
  readonly exists: boolean;
  readonly schemaCompatible: boolean;
  readonly projectCount: number | null;
  readonly threadCount: number | null;
  readonly categories: ReadonlyArray<LegacyScanCategory>;
  readonly excludedTelemetryItems: ReadonlyArray<string>;
}

export interface LegacyScanPayload {
  readonly targetStateDir?: string;
  readonly hasImportReceipt?: boolean;
  readonly sources?: ReadonlyArray<LegacyScanSource>;
}

export interface LegacyImportOutcome {
  readonly category: LegacyCategory;
  readonly status: string;
  readonly filesCopied: number;
  readonly bytesCopied: number;
}

export interface LegacyImportResultPayload {
  readonly sourceBrand?: string;
  readonly targetStateDir?: string;
  readonly restartRequired?: boolean;
  readonly outcomes?: ReadonlyArray<LegacyImportOutcome>;
  readonly error?: string;
}

const legacyInvokeCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "raylane:legacy-importer:invoke",
  tag: WS_METHODS.pluginsInvoke,
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const LEGACY_BRAND_PRIORITY: Readonly<Record<LegacyScanSource["brand"], number>> = {
  cobyte: -1,
  bytedock: 0,
  "t3-plus": 1,
  t3: 2,
  custom: 3,
};

/** Picks the best detected local source that has migratable data. */
export function pickBestLegacySource(
  sources: ReadonlyArray<LegacyScanSource>,
): LegacyScanSource | null {
  const ordered = [...sources].sort(
    (a, b) => LEGACY_BRAND_PRIORITY[a.brand] - LEGACY_BRAND_PRIORITY[b.brand],
  );
  const populated = ordered.find(
    (src) =>
      src.exists &&
      src.schemaCompatible &&
      ((src.projectCount ?? 0) > 0 ||
        (src.threadCount ?? 0) > 0 ||
        src.categories.some(
          (cat) =>
            (cat.category === "acpRuntime" ||
              cat.category === "providerAuth" ||
              cat.category === "antigravitySessions") &&
            cat.available,
        )),
  );
  if (populated) return populated;
  return (
    ordered.find((src) => src.exists && src.schemaCompatible) ??
    ordered.find((s) => s.exists) ??
    null
  );
}

function canPickDesktopFolder(): boolean {
  return typeof window !== "undefined" && typeof window.desktopBridge?.pickFolder === "function";
}

function canRelaunchDesktopApp(): boolean {
  return typeof window !== "undefined" && typeof window.desktopBridge?.relaunchApp === "function";
}

function canSyncWindowsDefenderExclusions(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.desktopBridge?.windowsDefenderExclusions?.apply === "function"
  );
}

interface LegacyMigrationPanelProps {
  readonly environmentId: EnvironmentId | null;
}

export function LegacyMigrationPanel({ environmentId }: LegacyMigrationPanelProps) {
  const gt = useGT();
  const runInvoke = useAtomCommand(legacyInvokeCommand);

  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [targetStateDir, setTargetStateDir] = useState<string>("");
  const [scanSources, setScanSources] = useState<ReadonlyArray<LegacyScanSource>>([]);
  const [selectedSourceDir, setSelectedSourceDir] = useState<string>("");
  const [customSourceDir, setCustomSourceDir] = useState<string>("");
  const [selectedCategories, setSelectedCategories] = useState<ReadonlyArray<LegacyCategory>>([]);
  const [importResult, setImportResult] = useState<LegacyImportResultPayload | null>(null);
  const [categoriesExpanded, setCategoriesExpanded] = useState(true);
  const hasDefenderBridge = canSyncWindowsDefenderExclusions();
  const [syncDefenderExclusions, setSyncDefenderExclusions] = useState(false);

  const hasRelaunchBridge = canRelaunchDesktopApp();
  const hasFolderPickerBridge = canPickDesktopFolder();

  const categoryLabel = (category: LegacyCategory): string => {
    switch (category) {
      case "settings":
        return gt("Settings");
      case "keybindings":
        return gt("Keybindings");
      case "themes":
        return gt("Themes");
      case "stateDb":
        return gt("Projects & Threads");
      case "attachments":
        return gt("Attachments");
      case "usageDb":
        return gt("Usage History");
      case "secrets":
        return gt("Provider Secrets");
      case "providerAuth":
        return gt("Provider Accounts (Antigravity / Codex)");
      case "acpRuntime":
        return gt("Antigravity ACP Runtime");
      case "antigravitySessions":
        return gt("Antigravity Session Context");
    }
  };

  const applyScanPayload = (payload: LegacyScanPayload, preferredCustomDir?: string) => {
    const sources = payload.sources ?? [];
    setTargetStateDir(payload.targetStateDir ?? "");
    setScanSources(
      sources.filter(
        (src, index) =>
          sources.findIndex((candidate) => candidate.baseDir === src.baseDir) === index,
      ),
    );
    const best = preferredCustomDir
      ? sources.find(
          (src) => src.exists && (src.brand === "custom" || src.baseDir === preferredCustomDir),
        )
      : pickBestLegacySource(sources);
    setSelectedSourceDir(best?.baseDir ?? "");
  };

  const clearScan = () => {
    setTargetStateDir("");
    setScanSources([]);
    setSelectedSourceDir("");
    setSelectedCategories([]);
    setSyncDefenderExclusions(false);
    setErrorText(null);
    setImportResult(null);
  };

  const handleScanLegacy = async (dirOverride?: string) => {
    if (!environmentId) {
      setErrorText(gt("No connected Raylane server environment."));
      return;
    }
    const targetCustomDir = (dirOverride ?? customSourceDir).trim();
    setBusy(true);
    clearScan();
    const res = await runInvoke({
      environmentId,
      input: {
        pluginId: "builtin.legacy-importer",
        method: "scan",
        payload: targetCustomDir ? { customSourceDir: targetCustomDir } : {},
      },
    });
    if (AsyncResult.isSuccess(res) && res.value.result) {
      applyScanPayload(res.value.result as LegacyScanPayload, targetCustomDir || undefined);
    } else {
      setErrorText(gt("Could not scan local profiles."));
    }
    setBusy(false);
  };

  const handleBrowseCustomSource = async () => {
    if (!hasFolderPickerBridge) return;
    const api = readLocalApi();
    if (!api) return;
    try {
      const picked = await api.dialogs.pickFolder(
        customSourceDir.trim() ? { initialPath: customSourceDir.trim() } : undefined,
      );
      if (!picked) return;
      setCustomSourceDir(picked);
      await handleScanLegacy(picked);
    } catch {
      setErrorText(gt("Failed to open folder picker."));
    }
  };

  const handleSelectSource = (src: LegacyScanSource) => {
    setSelectedSourceDir(src.baseDir);
    setSelectedCategories([]);
    setSyncDefenderExclusions(false);
    setImportResult(null);
    setErrorText(null);
  };

  const toggleCategory = (category: LegacyCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(category) ? prev.filter((item) => item !== category) : [...prev, category],
    );
  };

  const triggerRelaunch = async () => {
    if (!canRelaunchDesktopApp()) return;
    setRestarting(true);
    try {
      const ok = await window.desktopBridge?.relaunchApp?.("legacy-t3-migration");
      if (ok === false) {
        setRestarting(false);
      }
    } catch {
      setRestarting(false);
      setErrorText(gt("Import succeeded, but automatic restart failed. Please restart Raylane."));
    }
  };

  const activeSource = scanSources.find((s) => s.baseDir === selectedSourceDir) ?? null;
  const effectiveCategories = activeSource
    ? selectedCategories.filter((cat) =>
        activeSource.categories.some((entry) => entry.category === cat && entry.available),
      )
    : [];

  const handleImport = async () => {
    setReviewing(false);
    if (!environmentId) {
      setErrorText(gt("No connected Raylane server environment."));
      return;
    }
    if (!activeSource || effectiveCategories.length === 0) return;
    setBusy(true);
    setErrorText(null);
    setImportResult(null);
    const res = await runInvoke({
      environmentId,
      input: {
        pluginId: "builtin.legacy-importer",
        method: "import",
        payload: {
          sourceBaseDir: activeSource.baseDir,
          sourceBrand: activeSource.brand,
          categories: effectiveCategories,
          overwrite: true,
          deferLockedStateDb: true,
        },
      },
    });
    if (AsyncResult.isSuccess(res) && res.value.result) {
      const payload = res.value.result as LegacyImportResultPayload;
      setImportResult(payload);
      if (!payload.error) {
        if (syncDefenderExclusions && hasDefenderBridge) {
          try {
            await window.desktopBridge?.windowsDefenderExclusions?.apply({
              removeLegacyExclusions: true,
            });
          } catch {
            // Non-fatal: data migration already succeeded; Defender exclusions can be retried in Settings.
          }
        }
      }
    } else {
      const reason = AsyncResult.isFailure(res)
        ? errorDisplayMessage(squashAtomCommandFailure(res), m)
        : null;
      setErrorText(reason ?? gt("Legacy read-only import failed."));
    }
    setBusy(false);
  };

  const selectedTotalBytes = activeSource
    ? activeSource.categories
        .filter((cat) => cat.available && effectiveCategories.includes(cat.category))
        .reduce((acc, cat) => acc + cat.totalBytes, 0)
    : 0;

  return (
    <div className="flex flex-col gap-3">
      {errorText ? (
        <div className="rounded-md border border-error/30 bg-error-surface px-3 py-2 text-xs text-error">
          {errorText}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        <T>
          Scan CoByte, ByteDock and T3 Code profiles. Raylane copies only the categories you select
          and leaves the source unchanged.
        </T>
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={customSourceDir}
          disabled={busy || restarting}
          onChange={(e) => {
            setCustomSourceDir(e.currentTarget.value);
            clearScan();
          }}
          placeholder={gt("Custom profile folder (optional)")}
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
        />
        {hasFolderPickerBridge ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || restarting}
            onClick={() => void handleBrowseCustomSource()}
          >
            <FolderOpenIcon className="size-3.5" />
            <T>Browse Folder</T>
          </Button>
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || restarting}
          onClick={() => void handleScanLegacy()}
        >
          <RefreshCwIcon className="size-3.5" />
          <T>Scan Local Sources</T>
        </Button>
      </div>

      {targetStateDir ? (
        <div className="text-xs text-muted-foreground">
          <T>
            Target Raylane userdata: <Var>{targetStateDir}</Var>
          </T>
        </div>
      ) : null}

      {scanSources.length > 0 ? (
        <div className="flex flex-col gap-2">
          {scanSources.map((src) => {
            const acpCat = src.categories.find(
              (cat) => cat.category === "acpRuntime" && cat.available,
            );
            const authCat = src.categories.find(
              (cat) => cat.category === "providerAuth" && cat.available,
            );
            const sessionsCat = src.categories.find(
              (cat) => cat.category === "antigravitySessions" && cat.available,
            );
            return (
              <label
                key={src.baseDir}
                className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-background/60 p-2.5 text-xs"
              >
                <input
                  type="radio"
                  name="legacy-source"
                  checked={selectedSourceDir === src.baseDir}
                  disabled={!src.exists || busy || restarting}
                  onChange={() => handleSelectSource(src)}
                  className="mt-0.5"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {src.brand === "cobyte"
                        ? gt("CoByte (~/.cobyte)")
                        : src.brand === "bytedock"
                          ? gt("ByteDock (~/.bytedock)")
                          : src.brand === "t3-plus"
                            ? gt("T3 Code Plus (~/.t3-plus)")
                            : src.brand === "t3"
                              ? gt("T3 Code (~/.t3)")
                              : src.baseDir}
                    </span>
                    <span className="font-mono text-2xs text-muted-foreground">
                      {src.exists
                        ? src.schemaCompatible
                          ? gt("Compatible")
                          : gt("Empty")
                        : gt("Not found")}
                    </span>
                  </div>
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {src.userdataDir}
                  </span>
                  {src.exists ? (
                    <span className="text-2xs text-muted-foreground">
                      <T>
                        Projects: <Var>{src.projectCount ?? 0}</Var> · Threads:{" "}
                        <Var>{src.threadCount ?? 0}</Var>
                      </T>
                      {authCat ? ` · ${authCat.detail}` : ""}
                      {acpCat ? ` · ${acpCat.detail}` : ""}
                      {sessionsCat ? ` · ${sessionsCat.detail}` : ""}
                    </span>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>
      ) : null}

      {activeSource && activeSource.exists ? (
        <section className="flex flex-col gap-2 rounded-md border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:text-primary"
              onClick={() => setCategoriesExpanded((prev) => !prev)}
            >
              {categoriesExpanded ? (
                <ChevronDownIcon className="size-3.5" />
              ) : (
                <ChevronRightIcon className="size-3.5" />
              )}
              <T>Select Categories to Import (Read-Only Source Copy)</T>
            </button>
            <span className="font-mono text-2xs text-muted-foreground">
              {effectiveCategories.length} · {formatBytes(selectedTotalBytes)}
            </span>
          </div>

          {categoriesExpanded ? (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {activeSource.categories.map((cat) => (
                <label
                  key={cat.category}
                  className="flex items-center justify-between gap-2 rounded border border-border/60 px-2 py-1.5 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!cat.available || busy || restarting}
                      checked={effectiveCategories.includes(cat.category)}
                      onChange={() => toggleCategory(cat.category)}
                    />
                    <span className="truncate font-medium">{categoryLabel(cat.category)}</span>
                  </span>
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                    {cat.available ? formatBytes(cat.totalBytes) : "-"}
                  </span>
                </label>
              ))}
            </div>
          ) : null}

          {hasDefenderBridge ? (
            <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={syncDefenderExclusions}
                disabled={busy || restarting}
                onChange={(e) => setSyncDefenderExclusions(e.currentTarget.checked)}
              />
              <span>
                <T>
                  Sync Windows Defender exclusions (add current Raylane folders &amp; remove legacy
                  ByteDock / T3 Code / T3 Code Plus exclusions)
                </T>
              </span>
            </label>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={busy || restarting || !targetStateDir || effectiveCategories.length === 0}
              onClick={() => setReviewing(true)}
            >
              <DownloadIcon className="size-3.5" />
              {restarting ? (
                <T>Restarting Raylane…</T>
              ) : busy ? (
                <T>Migrating…</T>
              ) : (
                <T>Review import</T>
              )}
            </Button>
          </div>
        </section>
      ) : null}

      {reviewing && activeSource ? (
        <LegacyMigrationReview
          source={activeSource.userdataDir}
          target={targetStateDir}
          categories={effectiveCategories.map(categoryLabel)}
          onClose={() => setReviewing(false)}
          onConfirm={() => void handleImport()}
        />
      ) : null}

      {importResult ? (
        <section className="flex flex-col gap-1.5 rounded-md border border-success/30 bg-success/10 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-success">
            <span>
              {importResult.error ? (
                importResult.error
              ) : restarting ? (
                <T>Migration completed. Restarting Raylane automatically…</T>
              ) : importResult.restartRequired ? (
                <T>Import completed. Restart Raylane to apply staged databases and ACP runtime.</T>
              ) : (
                <T>Import completed safely with zero writes to the source directory.</T>
              )}
            </span>
            {importResult.restartRequired &&
            !importResult.error &&
            hasRelaunchBridge &&
            !restarting ? (
              <Button
                type="button"
                size="xs"
                variant="default"
                onClick={() => void triggerRelaunch()}
              >
                <RefreshCwIcon className="size-3.5" />
                <T>Restart Raylane Now</T>
              </Button>
            ) : null}
          </div>
          {importResult.outcomes?.map((item) => (
            <div key={item.category} className="font-mono text-2xs text-foreground">
              <T>
                <Var>{categoryLabel(item.category)}</Var>: <Var>{item.status}</Var> (
                <Var>{item.filesCopied}</Var> files, <Var>{formatBytes(item.bytesCopied)}</Var>)
              </T>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

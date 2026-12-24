import { scopeProjectRef } from "@raylane/client-runtime/environment";
import { errorDisplayMessage } from "@raylane/client-runtime/errors";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type LocalImportItemResult,
  LocalImportPreview,
  type LocalImportRequest,
  LocalImportResult,
  LocalImportReview,
  type LocalImportSelection,
  ProjectId,
  type ProviderInstanceId,
  type ScopedProjectRef,
  WS_METHODS,
} from "@raylane/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, FolderOpenIcon, ImportIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { waitForProject } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const command = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "raylane:local-import",
  tag: WS_METHODS.pluginsInvoke,
});
const readPreview = Schema.decodeUnknownSync(LocalImportPreview);
const readReview = Schema.decodeUnknownSync(LocalImportReview);
const readResult = Schema.decodeUnknownSync(LocalImportResult);
const readCapability = Schema.decodeUnknownSync(
  Schema.Struct({ localWorkspaceImport: Schema.optionalKey(Schema.Boolean) }),
);

type Props = {
  readonly environmentId: EnvironmentId;
  readonly finish?: ((ref?: ScopedProjectRef) => Promise<boolean>) | undefined;
  readonly onProviders?: (() => void) | undefined;
  readonly onImported?: (() => void) | undefined;
  readonly onOpenProject?: (() => void) | undefined;
};
type Mapping = LocalImportSelection["providers"][number];
type Row = LocalImportPreview["projects"][number];

function defaults(snapshot: LocalImportPreview): LocalImportSelection {
  const providers = snapshot.providers
    .filter((p) => p.status !== "conflict")
    .map((p) => ({ sourceId: p.id, targetId: p.status === "existing" ? p.id : null }));
  const projects = snapshot.projects
    .filter(
      (row) =>
        row.status === "available" &&
        (!row.parent ||
          snapshot.projects.some(
            (p) => p.id === row.parent && (p.status === "available" || p.status === "existing"),
          )),
    )
    .map((p) => p.id);
  return { revision: snapshot.revision, providers, projects };
}

export function LocalWorkspaceImport(props: Props) {
  if (!window.desktopBridge?.manageLocalComponent) return null;
  return <ConnectedImport key={props.environmentId} {...props} />;
}

function ConnectedImport(props: Props) {
  const { environmentId, finish, onImported, onProviders } = props;
  const gt = useGT();
  const start = useNewThreadHandler();
  const invoke = useAtomCommand(command, { reportFailure: false });
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LocalImportPreview | null>(null);
  const [selection, setSelection] = useState<LocalImportSelection | null>(null);
  const [review, setReview] = useState<typeof LocalImportReview.Type | null>(null);
  const [result, setResult] = useState<LocalImportResult | null>(null);
  const [filter, setFilter] = useState("");

  const call = useStableCallback(async (payload?: LocalImportRequest) => {
    const response = await invoke({
      environmentId,
      input: {
        pluginId: "builtin.control-plane",
        method: payload ? "localWorkspaceImport" : "getState",
        payload: payload ?? {},
      },
    });
    if (AsyncResult.isFailure(response))
      throw new Error(
        errorDisplayMessage(squashAtomCommandFailure(response), m) ?? gt("Import failed."),
      );
    return response.value.result;
  });
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- The paired host advertises local import support on the authenticated connection.
  useEffect(() => {
    let disposed = false;
    void call()
      .then((value) => {
        if (!disposed) setSupported(readCapability(value).localWorkspaceImport === true);
      })
      .catch(() => {
        if (!disposed) setSupported(false);
      });
    return () => {
      disposed = true;
    };
  }, [call]);

  async function run(task: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : gt("Import failed."));
    } finally {
      setPending(false);
    }
  }
  const scan = () =>
    run(async () => {
      setOpen(true);
      setFilter("");
      setPreview(null);
      setSelection(null);
      setReview(null);
      setResult(null);
      const next = readPreview(await call({ action: "preview" }));
      setPreview(next);
      setSelection(defaults(next));
    });
  const close = () =>
    run(async () => {
      if (review) await call({ action: "reject", requestId: review.requestId }).catch(() => null);
      setReview(null);
      setOpen(false);
      if (result && finish) await finish();
    });
  const changeProvider = (sourceId: ProviderInstanceId, mapping: Mapping | null) => {
    if (!selection) return;
    const rest = selection.providers.filter((m) => m.sourceId !== sourceId);
    setSelection({ ...selection, providers: mapping ? [...rest, mapping] : rest });
  };
  const changeProject = (row: Row, checked: boolean) => {
    if (!selection || !preview) return;
    const ids = new Set(selection.projects);
    if (checked) {
      ids.add(row.id);
      if (row.parent && preview.projects.find((p) => p.id === row.parent)?.status !== "existing")
        ids.add(row.parent);
    } else {
      ids.delete(row.id);
      for (const child of preview.projects) if (child.parent === row.id) ids.delete(child.id);
    }
    setSelection({ ...selection, projects: [...ids] });
  };
  const confirm = () =>
    run(async () => {
      if (!selection) return;
      if (!review) {
        setReview(readReview(await call({ action: "review", selection })));
        return;
      }
      const next = readResult(
        await call({ action: "approve", selection, requestId: review.requestId }),
      );
      setFilter("");
      setResult(next);
      setReview(null);
      onImported?.();
    });

  if (!supported) return null;
  const providerCount = selection?.providers.length ?? 0;
  const projectCount = selection?.projects.length ?? 0;
  const targets = selection?.providers.map((p) => p.targetId ?? p.sourceId) ?? [];
  const duplicate = new Set(targets).size !== targets.length;
  const query = review ? "" : filter.trim().toLowerCase();
  const projectIndex = new Map(preview?.projects.map((row) => [row.id, row]));
  const chosenProjects = new Set(selection?.projects);
  const visibleProjects =
    preview?.projects.filter(
      (row) =>
        (!(result || review) || chosenProjects.has(row.id)) &&
        (!query ||
          row.title.toLowerCase().includes(query) ||
          row.root.toLowerCase().includes(query)),
    ) ?? [];
  const labels = {
    available: gt("New"),
    existing: gt("Already here"),
    conflict: gt("Choose a match"),
    setup: gt("Setup required"),
    missing: gt("Folder not found"),
    disabled: gt("Disabled"),
    scratch: gt("Temporary workspace"),
    archived: gt("Archived"),
    created: gt("Added"),
    skipped: gt("Skipped"),
    failed: gt("Failed"),
  };
  const outcome = (row: LocalImportItemResult) => {
    if (row.reason === "auth") return gt("Sign in required");
    if (row.reason === "unavailable") return gt("Check installation");
    if (row.reason === "incomplete") return gt("Added without some project settings");
    if (row.reason === "provider") return gt("Added · choose a model");
    if (row.reason === "parent") return gt("Parent unavailable");
    if (row.reason === "conflict") return gt("Provider conflict");
    if (row.reason === "invalid") return gt("Check the project folder");
    return labels[row.status];
  };
  const subtitle = gt("Keep your projects and providers. Start with empty conversations.");
  const showRetry =
    result &&
    [...result.providers, ...result.projects].some(
      (row) => (row.status === "failed" || row.status === "skipped") && !row.targetId,
    );
  return (
    <>
      <div
        className="flex flex-wrap items-center justify-between gap-3 py-3"
        data-testid="local-workspace-import"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <img src="/favicon-32x32.png" className="size-8" alt="" />
          <span className="min-w-0 text-xs text-muted-foreground">{subtitle}</span>
        </div>
        <Button size="sm" variant="outline" onClick={() => void scan()} disabled={pending}>
          <ImportIcon />
          <T>Import from Raylane</T>
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value && !pending) void close();
        }}
      >
        <DialogPopup className="sm:max-w-2xl" showCloseButton={!pending}>
          <DialogHeader>
            <DialogTitle>
              {result
                ? gt("Import results")
                : review
                  ? gt("Confirm import")
                  : gt("Import from Raylane")}
            </DialogTitle>
            <DialogDescription>
              {result
                ? gt("Check provider setup before starting a new thread.")
                : gt(
                    "Only the selected items will be added. Conversations, keys and scripts stay in Raylane.",
                  )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {error ? (
              <p role="alert" className="mb-3 break-words text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {pending && !preview ? (
              <p role="status" className="text-sm text-muted-foreground">
                <T>Reading local profile…</T>
              </p>
            ) : null}
            {preview && selection ? (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center gap-2 break-all text-xs text-muted-foreground">
                  <span>{preview.source}</span>
                  <ArrowRightIcon className="size-3 shrink-0" />
                  <span>{preview.destination}</span>
                </div>
                {!preview.providerIssue &&
                !preview.projectIssue &&
                !preview.providers.length &&
                !preview.projects.length ? (
                  <p role="status">{gt("Nothing to import")}</p>
                ) : null}
                {!result ? (
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Memory and skills use the provider profile and project folder on this
                      computer. They are not copied.
                    </T>
                  </p>
                ) : null}
                <section hidden={!!(review || result) && providerCount === 0}>
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <h3 className="font-medium">
                      <T>Providers</T> · {providerCount}/{preview.providers.length}
                    </h3>
                    {!review && !result ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          setSelection({
                            ...selection,
                            providers: providerCount ? [] : defaults(preview).providers,
                          })
                        }
                      >
                        {providerCount ? gt("Clear selection") : gt("Select available")}
                      </Button>
                    ) : null}
                  </div>
                  {preview.providerIssue ? (
                    <p className="text-xs text-destructive">
                      <T>Cannot read provider settings. You can still import projects.</T>
                    </p>
                  ) : null}
                  {duplicate ? (
                    <p className="text-xs text-destructive">
                      <T>Choose a different target for each provider.</T>
                    </p>
                  ) : null}
                  {preview.providers.map((p) => {
                    const chosen = selection.providers.find((s) => s.sourceId === p.id);
                    const entry = result?.providers.find((r) => r.id === p.id);
                    if ((review || result) && !chosen) return null;
                    const matched = p.targets.find((t) => t.id === chosen?.targetId);
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center gap-2 border-b border-border/60 py-2"
                      >
                        {!result && !review ? (
                          <Checkbox
                            aria-label={p.label}
                            checked={!!chosen}
                            disabled={pending || p.status === "conflict"}
                            onCheckedChange={(on) =>
                              changeProvider(
                                p.id,
                                on
                                  ? {
                                      sourceId: p.id,
                                      targetId: p.status === "existing" ? p.id : null,
                                    }
                                  : null,
                              )
                            }
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">
                            {p.label}
                            {matched && review ? " → " + matched.label : null}
                          </p>
                          <p className="break-all text-xs text-muted-foreground">
                            {p.driver} · {p.id}
                            {entry?.shadowProfile || p.context === "separate"
                              ? " · " + gt("Separate profile")
                              : p.context === "native" && !matched
                                ? " · " + gt("Native profile")
                                : null}
                            {p.defaultModel ? " · " + p.defaultModel : null}
                          </p>
                          {entry?.memorySummary !== undefined || entry?.skillCount !== undefined ? (
                            <p className="break-words text-xs text-muted-foreground">
                              {[
                                entry.memorySummary === undefined
                                  ? null
                                  : entry.memorySummary
                                    ? gt("Memory summary found")
                                    : gt("No memory summary found"),
                                entry.skillCount === undefined
                                  ? null
                                  : gt("Skills reported") + " · " + entry.skillCount,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ) : null}
                        </div>
                        {!result && !review && p.targets.length > 0 ? (
                          <Select
                            value={
                              !chosen
                                ? "skip"
                                : chosen.targetId
                                  ? "map:" + chosen.targetId
                                  : "create"
                            }
                            disabled={pending}
                            onValueChange={(value) => {
                              const match = p.targets.find((t) => "map:" + t.id === value);
                              changeProvider(
                                p.id,
                                value === "skip"
                                  ? null
                                  : { sourceId: p.id, targetId: match?.id ?? null },
                              );
                            }}
                          >
                            <SelectTrigger aria-label={p.label} size="sm">
                              <SelectValue>
                                {!chosen ? gt("Skip") : (matched?.label ?? gt("New"))}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value="skip">
                                <T>Skip</T>
                              </SelectItem>
                              {p.status !== "conflict" && p.status !== "existing" ? (
                                <SelectItem value="create">
                                  <T>New</T>
                                </SelectItem>
                              ) : null}
                              {p.targets.map((t) => (
                                <SelectItem key={t.id} value={"map:" + t.id}>
                                  {t.label} · {t.id}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          {entry ? outcome(entry) : matched ? labels.existing : labels[p.status]}
                        </span>
                      </div>
                    );
                  })}
                </section>

                <section hidden={!!(review || result) && projectCount === 0}>
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <h3 className="font-medium">
                      <T>Projects</T> · {projectCount}/{preview.projects.length}
                    </h3>
                    {!review && !result ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          setSelection({
                            ...selection,
                            projects: projectCount ? [] : defaults(preview).projects,
                          })
                        }
                      >
                        {projectCount ? gt("Clear selection") : gt("Select available")}
                      </Button>
                    ) : null}
                  </div>
                  {preview.projectIssue ? (
                    <p className="text-xs text-destructive">
                      <T>Cannot read the project list. You can still import providers.</T>
                    </p>
                  ) : null}
                  {!review && (result ? projectCount : preview.projects.length) > 5 ? (
                    <Input
                      size="sm"
                      type="search"
                      value={filter}
                      placeholder={gt("Search projects")}
                      aria-label={gt("Search projects")}
                      onChange={(event) => setFilter(event.currentTarget.value)}
                    />
                  ) : null}
                  {query && visibleProjects.length === 0 ? (
                    <p role="status" className="py-2 text-xs text-muted-foreground">
                      {gt("No matching projects")}
                    </p>
                  ) : null}
                  {visibleProjects.map((row) => {
                    const chosen = chosenProjects.has(row.id);
                    const entry = result?.projects.find((item) => item.id === row.id);
                    const parent = row.parent ? projectIndex.get(row.parent) : undefined;
                    const unavailable = !!row.parent && (!parent || parent.status === "missing");
                    return (
                      <div
                        key={row.id}
                        className="flex min-w-0 items-center gap-2 border-b border-border/60 py-2"
                      >
                        {!review && !result ? (
                          <Checkbox
                            aria-label={row.title}
                            disabled={
                              pending ||
                              row.status === "missing" ||
                              row.status === "existing" ||
                              unavailable
                            }
                            checked={chosen}
                            onCheckedChange={(value) => changeProject(row, value)}
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium">
                            {parent ? parent.title + " / " : null}
                            {row.title}
                          </p>
                          <p className="break-all text-xs text-muted-foreground">{row.root}</p>
                          {row.folders > 0 ? (
                            <p className="text-xs text-muted-foreground">
                              {gt("Tracked folders")} · {row.folders}
                            </p>
                          ) : null}
                          {row.skippedFolders > 0 ? (
                            <p className="text-xs text-destructive">
                              <T>Some tracked folders are unavailable.</T>
                            </p>
                          ) : null}
                        </div>
                        <span className="max-w-32 text-right text-xs text-muted-foreground">
                          {entry
                            ? outcome(entry)
                            : unavailable
                              ? gt("Parent unavailable")
                              : labels[row.status]}
                        </span>
                        {entry?.targetId && row.status !== "archived" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            aria-label={gt("New thread in {project}", { project: row.title })}
                            onClick={() =>
                              void run(async () => {
                                if (!entry.targetId) return;
                                const ref = scopeProjectRef(
                                  environmentId,
                                  ProjectId.make(entry.targetId),
                                );
                                await waitForProject(ref);
                                if (finish) {
                                  if (!(await finish(ref))) return;
                                } else {
                                  props.onOpenProject?.();
                                  await start(ref);
                                }
                                setOpen(false);
                              })
                            }
                          >
                            <FolderOpenIcon />
                            <T>New thread</T>
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              </div>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            {showRetry ? (
              <Button disabled={pending} variant="outline" onClick={() => void scan()}>
                <T>Refresh preview</T>
              </Button>
            ) : null}
            {result && onProviders && result.providers.length > 0 ? (
              <Button
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  onProviders();
                }}
              >
                <T>Provider settings</T>
              </Button>
            ) : null}
            <Button variant="outline" disabled={pending} onClick={() => void close()}>
              {result ? gt("Done") : gt("Cancel")}
            </Button>
            {error && !result ? (
              <Button
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    if (review)
                      await call({ action: "reject", requestId: review.requestId }).catch(
                        () => null,
                      );
                    setReview(null);
                    const next = readPreview(await call({ action: "preview" }));
                    setPreview(next);
                    setSelection(defaults(next));
                  })
                }
              >
                <T>Refresh preview</T>
              </Button>
            ) : null}
            {!result && !error && preview ? (
              <Button
                disabled={pending || duplicate || providerCount + projectCount === 0}
                onClick={() => void confirm()}
              >
                {pending ? gt("Working…") : review ? gt("Confirm import") : gt("Review selection")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

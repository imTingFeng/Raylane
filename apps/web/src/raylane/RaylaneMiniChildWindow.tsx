import { scopedThreadKey } from "@raylane/client-runtime/environment";
import type { SideThreadOpenIntent } from "@raylane/client-runtime/side-thread";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import type { ChildThreadApproval } from "@raylane/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  isProviderNativeSubagentThread,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type RuntimeMode,
  type ScopedThreadRef,
  type ThreadId,
} from "@raylane/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  SendHorizontalIcon,
  TerminalIcon,
} from "lucide-react";
import { memo, useState, type FormEvent } from "react";
import { create } from "zustand";

import ChatMarkdown from "~/components/ChatMarkdown";
import { ComposerPendingApprovalActions } from "~/components/chat/ComposerPendingApprovalActions";
import { newMessageId } from "~/lib/utils";
import { useThreadProjection } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE, DEFAULT_RUNTIME_MODE } from "~/types";
import { formatCommandIntentName, resolveCommandPresentation } from "./commandIntent";

function basename(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  return parts.at(-1) || path;
}

type MiniEntry =
  | { readonly kind: "user"; readonly id: string; readonly text: string }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
    }
  | {
      readonly kind: "command";
      readonly id: string;
      readonly title: string | undefined;
      readonly input: string;
      readonly output: string | undefined;
      readonly status: OrchestrationV2TurnItem["status"];
    }
  | {
      readonly kind: "files";
      readonly id: string;
      readonly changes: ReadonlyArray<{
        readonly file: string;
        readonly additions: number;
        readonly deletions: number;
      }>;
    }
  | { readonly kind: "reads"; readonly id: string; readonly count: number }
  | { readonly kind: "reasoning"; readonly id: string; readonly text: string }
  | { readonly kind: "error"; readonly id: string; readonly text: string };

function buildMiniEntries(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  settled: boolean,
): MiniEntry[] {
  const entries: MiniEntry[] = [];
  let pendingReads = 0;
  let pendingReadId = "";
  const pendingFiles = new Map<string, { additions: number; deletions: number }>();
  let pendingFileId = "";

  const flushReads = () => {
    if (pendingReads === 0) return;
    entries.push({ kind: "reads", id: pendingReadId, count: pendingReads });
    pendingReads = 0;
  };
  const flushFiles = () => {
    if (pendingFiles.size === 0) return;
    entries.push({
      kind: "files",
      id: pendingFileId,
      changes: [...pendingFiles.entries()].map(([file, counts]) => ({
        file,
        additions: counts.additions,
        deletions: counts.deletions,
      })),
    });
    pendingFiles.clear();
  };

  let latestReasoning: { id: string; text: string } | null = null;

  for (const item of items) {
    switch (item.type) {
      case "user_message": {
        flushReads();
        flushFiles();
        const text = item.text.trim();
        if (text) entries.push({ kind: "user", id: item.id, text });
        break;
      }
      case "assistant_message": {
        flushReads();
        flushFiles();
        const text = item.text.trim();
        if (text) {
          entries.push({
            kind: "assistant",
            id: item.id,
            text,
            streaming: item.status === "running",
          });
        }
        break;
      }
      case "command_execution": {
        flushReads();
        flushFiles();
        entries.push({
          kind: "command",
          id: item.id,
          title: item.title ?? undefined,
          input: item.input.trim(),
          output: item.output?.trim(),
          status: item.status,
        });
        break;
      }
      case "file_change": {
        flushReads();
        if (pendingFiles.size === 0) pendingFileId = item.id;
        const file = basename(item.fileName);
        const prev = pendingFiles.get(file) ?? { additions: 0, deletions: 0 };
        pendingFiles.set(file, {
          additions: prev.additions + (item.additions ?? 0),
          deletions: prev.deletions + (item.deletions ?? 0),
        });
        break;
      }
      case "file_search": {
        flushFiles();
        if (pendingReads === 0) pendingReadId = item.id;
        pendingReads += 1;
        break;
      }
      case "dynamic_tool": {
        const name = (item.toolName ?? "").toLowerCase();
        if (name.includes("read") || name.includes("search") || name.includes("grep")) {
          flushFiles();
          if (pendingReads === 0) pendingReadId = item.id;
          pendingReads += 1;
        }
        break;
      }
      case "reasoning": {
        if (item.text.trim()) latestReasoning = { id: item.id, text: item.text.trim() };
        break;
      }
      case "error": {
        flushReads();
        flushFiles();
        const text = item.title?.trim();
        if (text) entries.push({ kind: "error", id: item.id, text });
        break;
      }
    }
  }
  flushReads();
  flushFiles();

  if (!settled && latestReasoning !== null) {
    entries.push({ kind: "reasoning", id: latestReasoning.id, text: latestReasoning.text });
  }
  return entries;
}

function MiniUserBubble({ text }: { readonly text: string }) {
  const gt = useGT();
  const long = text.length > 220;
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="rl-mini-user">
      <div className="rl-mini-user-bubble">
        <span>{long && !expanded ? `${text.slice(0, 210).trimEnd()}…` : text}</span>
        {long ? (
          <button
            type="button"
            className="rl-mini-more"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? gt("Show less") : gt("Show more")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function MiniCommandStep({
  entry,
}: {
  readonly entry: Extract<MiniEntry, { readonly kind: "command" }>;
}) {
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const presentation = resolveCommandPresentation({
    title: entry.title,
    command: entry.input,
  });
  const intent = formatCommandIntentName(presentation, messages);

  return (
    <div className="rl-mini-cmd" data-failed={entry.status === "failed" || undefined}>
      <button
        type="button"
        className="rl-mini-cmd-hd"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <TerminalIcon size={11} aria-hidden className="shrink-0" />
        {intent ? <span className="rl-mini-cmd-intent">{intent}</span> : null}
        <span className="rl-mini-cmd-preview">{presentation.preview || entry.input}</span>
        <span className="rl-chev" aria-hidden>
          {open ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} />}
        </span>
      </button>
      {open ? (
        <div className="rl-mini-cmd-body">
          {entry.input ? <pre className="rl-mini-pre">{entry.input}</pre> : null}
          {entry.output ? (
            <pre className="rl-mini-pre rl-mini-pre-out">
              {entry.output.length > 1_200 ? `…${entry.output.slice(-1_200)}` : entry.output}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MiniApprovalCard({ entry }: { readonly entry: ChildThreadApproval }) {
  const gt = useGT();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;

  return (
    <div className="rl-approve-bar">
      <div className="rl-approve-copy">
        <span className="rl-approve-title">
          <span className="rl-dot" data-kind="warn" aria-hidden />
          <strong>{gt("Approval needed")}</strong>
        </span>
        <span className="rl-approve-detail">{approval.detail || approval.requestKind}</span>
      </div>
      <div className="rl-approve-actions">
        <ComposerPendingApprovalActions
          presentation="inline"
          requestId={approval.requestId}
          isResponding={busy}
          canRespond={approval.responseCapability === "live"}
          disabled={!canRespond}
          options={approval.options}
          onRespondToApproval={async (requestId, decision) => {
            if (!canRespond || busy) return;
            setBusy(true);
            setError(null);
            const res = await respond({
              environmentId: entry.thread.environmentId,
              input: { threadId: entry.thread.threadId, requestId, decision },
            });
            if (res._tag === "Failure" && !isAtomCommandInterrupted(res)) {
              const failure = squashAtomCommandFailure(res);
              setError(failure instanceof Error ? failure.message : gt("Failed"));
            }
            setBusy(false);
            return res;
          }}
        />
      </div>
      {error ? <div className="rl-err-line">{error}</div> : null}
    </div>
  );
}

/** Tray and timeline cards share unsent text, independent of the full thread composer. */
interface MiniDraft {
  readonly text: string;
  readonly sending: boolean;
  readonly error: string | null;
}

const useMiniDrafts = create<ReadonlyMap<string, MiniDraft>>(() => new Map());

function writeMiniDraft(key: string, draft: MiniDraft) {
  const drafts = new Map(useMiniDrafts.getState());
  if (draft.text || draft.sending || draft.error) drafts.set(key, draft);
  else drafts.delete(key);
  useMiniDrafts.setState(drafts, true);
}

/** Keep the send in flight across card switches and clear only the submitted revision. */
function MiniChildComposer({
  childRef,
  title,
  runtimeMode,
}: {
  readonly childRef: ScopedThreadRef;
  readonly title: string;
  readonly runtimeMode: RuntimeMode;
}) {
  const gt = useGT();
  const key = scopedThreadKey(childRef);
  const draft = useMiniDrafts((drafts) => drafts.get(key));
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft?.text.trim();
    if (!draft || !text || draft.sending || useMiniDrafts.getState().get(key) !== draft) return;
    const submitted = { ...draft, sending: true, error: null };
    writeMiniDraft(key, submitted);
    const result = await startTurn({
      environmentId: childRef.environmentId,
      input: {
        threadId: childRef.threadId,
        message: { messageId: newMessageId(), role: "user", text, attachments: [] },
        runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    const current = useMiniDrafts.getState().get(key);
    if (!current) return;
    let error = null;
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      error = failure instanceof Error && failure.message ? failure.message : gt("Failed");
    }
    writeMiniDraft(key, {
      text: result._tag === "Success" && current === submitted ? "" : current.text,
      sending: false,
      error,
    });
  };

  return (
    <>
      {draft?.error ? (
        <div role="alert" className="rl-err-line">
          {draft.error}
        </div>
      ) : null}
      <form className="rl-mini-composer" onSubmit={(event) => void handleSend(event)}>
        <span className="max-w-1/3 truncate text-xs text-muted-foreground">{title}</span>
        <input
          aria-label={gt("Message {title}", { title })}
          value={draft?.text ?? ""}
          onChange={(event) =>
            writeMiniDraft(key, {
              text: event.target.value,
              sending: draft?.sending ?? false,
              error: null,
            })
          }
          placeholder={gt("Send")}
        />
        <button
          type="submit"
          className="rl-mini-send"
          disabled={draft?.sending || !draft?.text.trim()}
          aria-label={gt("Send")}
        >
          <SendHorizontalIcon size={12} aria-hidden />
        </button>
      </form>
    </>
  );
}

/** Embedded L1/L2 conversation with its own follow-up input and inline approvals. */
export const RaylaneMiniChildWindow = memo(function RaylaneMiniChildWindow({
  childRef,
  title,
  modelLabel,
  fallbackProgress,
  fallbackResult,
  status,
  approvals,
  canReply,
  onOpenThread,
}: {
  readonly childRef: ScopedThreadRef | null;
  readonly title: string;
  readonly modelLabel: string | null;
  readonly fallbackProgress?: string | undefined;
  readonly fallbackResult?: string | null | undefined;
  readonly status: OrchestrationV2Subagent["status"];
  readonly approvals: ReadonlyArray<ChildThreadApproval>;
  readonly canReply: boolean;
  readonly onOpenThread?: ((threadId: ThreadId, intent: SideThreadOpenIntent) => void) | undefined;
}) {
  const gt = useGT();
  const thread = useThreadProjection(childRef);
  const canOperate = useEnvironmentScope(
    childRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const settled =
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "interrupted";
  const items = thread?.projection.turnItems ?? [];
  const entries = buildMiniEntries(items, settled);

  const providerNative = thread && isProviderNativeSubagentThread(thread.projection.thread);

  return (
    <div className="rl-mini-win">
      {modelLabel || (onOpenThread && childRef) ? (
        <div className="rl-mini-hd">
          <span className="rl-mini-model">{modelLabel ?? gt("Subagent")}</span>
          {onOpenThread && childRef ? (
            <button
              type="button"
              className="rl-mini-popout"
              onClick={() => onOpenThread(childRef.threadId, "panel")}
            >
              <Columns2Icon size={11} aria-hidden />
              <span>{gt("Open in side panel")}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="rl-mini-stream">
        {entries.length > 0 ? (
          entries.map((entry) => {
            switch (entry.kind) {
              case "user":
                return <MiniUserBubble key={entry.id} text={entry.text} />;
              case "assistant":
                return (
                  <div key={entry.id} className="rl-mini-assistant">
                    <ChatMarkdown
                      text={entry.text}
                      cwd={undefined}
                      threadRef={childRef ?? undefined}
                      isStreaming={entry.streaming}
                    />
                  </div>
                );
              case "command":
                return <MiniCommandStep key={entry.id} entry={entry} />;
              case "files":
                return (
                  <div key={entry.id} className="rl-mini-step">
                    <span className="rl-trail-key">{gt("Changes")}</span>
                    {entry.changes.map((change) => (
                      <span key={change.file} className="rl-file-chip">
                        <code className="rl-ftok">{change.file}</code>
                        {change.additions > 0 ? (
                          <em className="rl-dp">+{change.additions}</em>
                        ) : null}
                        {change.deletions > 0 ? (
                          <em className="rl-dm">−{change.deletions}</em>
                        ) : null}
                      </span>
                    ))}
                  </div>
                );
              case "reads":
                return (
                  <div key={entry.id} className="rl-mini-step">
                    <span className="rl-trail-key">
                      {gt("Read")} · {entry.count}
                    </span>
                  </div>
                );
              case "reasoning":
                return (
                  <div key={entry.id} className="rl-mini-reason">
                    {entry.text.length > 360 ? `…${entry.text.slice(-360)}` : entry.text}
                  </div>
                );
              case "error":
                return (
                  <div key={entry.id} className="rl-err-line">
                    {entry.text}
                  </div>
                );
            }
          })
        ) : fallbackResult?.trim() ? (
          <div className="rl-mini-assistant">
            <ChatMarkdown
              text={fallbackResult.trim()}
              cwd={undefined}
              threadRef={childRef ?? undefined}
            />
          </div>
        ) : fallbackProgress?.trim() ? (
          <div className="rl-mini-reason">{fallbackProgress.trim()}</div>
        ) : (
          <div className="rl-mini-reason">{gt("Running")}</div>
        )}

        {approvals.map((entry) => (
          <MiniApprovalCard
            key={`${entry.thread.threadId}:${entry.approval.requestId}`}
            entry={entry}
          />
        ))}
      </div>

      {canReply && childRef && canOperate && !providerNative ? (
        <MiniChildComposer
          childRef={childRef}
          title={title}
          runtimeMode={thread?.projection.thread.runtimeMode ?? DEFAULT_RUNTIME_MODE}
        />
      ) : null}
    </div>
  );
});

import type { JsonNode } from "@raylane/plugin-ui-renderer/protocol";
import type {
  RemoteUiModuleDescriptor,
  RemoteUiModuleId,
  WebPushSubscriptionPayload,
} from "@raylane/surface-bridge";
import type {
  RelayCoordinatorSummary,
  RelayHostApproval,
  RelayHostDefaults,
  RelayModelSummary,
} from "@raylane/surface-bridge/remote";

export type Tier = 0 | 1 | 2;
export type ConnectionStatus = "Idle" | "Sending" | "Live" | "Offline (cached)" | "Sleeping";
export type TransportMode = "relay" | "webrtc";
export type OutboxState = "queued" | "sending" | "retrying" | "stopped";

export interface HostSummary {
  hostId: string;
  label: string;
  endpointOrigin: string;
  deviceId: string;
  tier: Tier;
  environmentId?: string;
  addedAt: number;
}

export interface ShellThreadRow {
  updatedAtMs?: number;
  id: string;
  title: string;
  projectId: string;
  running: boolean;
  archived?: boolean;
  settled?: boolean;
  isChild?: boolean;
  sideChat?: boolean;
  parentThreadId?: string | null;
  preview?: string | null;
  model?: RelayModelSummary;
  coordinator?: RelayCoordinatorSummary;
  runtimeMode?: string;
  interactionMode?: string;
}

export interface Shell {
  seq: number;
  projects: { id: string; title: string }[];
  threads: ShellThreadRow[];
  hostDefaults?: RelayHostDefaults;
  hostApprovals?: RelayHostApproval[];
  approvalVersion?: number;
  panel?: JsonNode;
}

export interface Block {
  offset: number;
  kind: "paragraph" | "code" | "heading";
  text: string;
}

export interface Attachment {
  id: string;
  name?: string;
  mimeType: string;
}

export interface Message {
  id: string;
  role: string;
  text: string;
  attachments?: Attachment[];
  blocks?: Block[];
  pending?: boolean;
  outboxState?: OutboxState;
  attempts?: number;
  delivered?: boolean;
  replied?: boolean;
}

export interface Card {
  id: string;
  kind: "approval" | "question";
  text: string;
  risk?: "standard" | "high";
  desktopOnly?: boolean;
  questions?: { id: string; text: string; options: string[] }[];
}

export interface Thread {
  seq: number;
  messages: Message[];
  cards: Card[];
  historyCursor?: string | null;
  running: boolean;
  model?: RelayModelSummary;
  coordinator?: RelayCoordinatorSummary;
  runtimeMode?: string;
  interactionMode?: string;
}

export type WriteOp =
  | "message.send"
  | "approval.respond"
  | "question.respond"
  | "thread.coordinator.set"
  | "host.approval.respond";

export interface Command {
  stopped?: boolean | undefined;
  state?: OutboxState | undefined;
  attempts?: number | undefined;
  lastError?: string | undefined;
  queuedAt?: number | undefined;
  op: WriteOp;
  args: {
    threadId?: string;
    commandId: string;
    text?: string;
    requestId?: string;
    decision?: "allow" | "deny" | "approve" | "reject";
    enabled?: boolean;
    note?: string;
    answers?: Record<string, string>;
  };
}

export interface RemoteModuleItem extends RemoteUiModuleDescriptor {
  cached: boolean;
}

export interface LoadedModule {
  moduleId: RemoteUiModuleId;
  version: string;
  bytes: Uint8Array<ArrayBuffer>;
  fromCache: boolean;
}

export interface HostPushConfig {
  supported: boolean;
  vapidPublicKey: string | null;
  subscribed: boolean;
  privacyMode: "redacted" | "preview";
}

export type Action =
  | { type: "newThread"; hostId: string; projectId: string; commandId: string }
  | {
      type: "sendFiles";
      hostId: string;
      threadId: string;
      commandId: string;
      text: string;
      files: File[];
    }
  | { type: "begin"; fragment: string; tier: Tier; replaceAll?: boolean }
  | { type: "confirm"; sas: string }
  | { type: "resume"; hostId?: string }
  | { type: "hosts.list" }
  | { type: "host.switch"; hostId: string }
  | { type: "host.forget"; hostId: string }
  | { type: "forget" }
  | { type: "refresh" }
  | { type: "visible"; active: boolean }
  | { type: "select"; id: string | null; hostId?: string | undefined }
  | { type: "history"; hostId?: string | undefined }
  | { type: "resolve-write"; id: string; retry: boolean; hostId?: string | undefined }
  | { type: "write"; command: Command; hostId?: string | undefined }
  | {
      type: "media";
      attachmentId: string;
      original: boolean;
      ticket: string;
      hostId?: string | undefined;
      threadId?: string | undefined;
    }
  | { type: "module.list" }
  | {
      type: "module";
      moduleId?: RemoteUiModuleId | undefined;
      open: boolean;
      hostId?: string | undefined;
    }
  | { type: "push.config" }
  | {
      type: "push.subscribe";
      subscription: WebPushSubscriptionPayload;
      hostId?: string | undefined;
    }
  | { type: "push.unsubscribe"; endpoint?: string; hostId?: string | undefined }
  | { type: "rtc.pref"; enabled: boolean; supported?: boolean | undefined }
  | { type: "rtc.offer"; gen: number; sdp?: string | undefined; error?: string | undefined }
  | { type: "rtc.state"; gen: number; state: "open" | "closed" }
  | {
      type: "rtc.response";
      id: number;
      ok: boolean;
      status: number;
      body?: ArrayBuffer | undefined;
      error?: string | undefined;
    }
  | { type: "rtc.chunk"; id: number; text: string }
  | { type: "rtc.end"; id: number; status?: number; error?: string | undefined };

export type Notice =
  | { type: "created"; commandId: string; threadId: string }
  | { type: "writeFailed"; commandId: string; message: string }
  | { type: "upload"; commandId: string; progress: number }
  | { type: "filesSent"; commandId: string }
  | { type: "sas"; value: string; hostLabel: string; keyReplaced?: boolean | undefined }
  | { type: "paired"; tier: Tier; host: HostSummary }
  | { type: "hosts"; items: HostSummary[]; activeHostId: string | null }
  | { type: "host.removed"; hostId: string; items: HostSummary[]; activeHostId: string | null }
  | { type: "locked"; reason: string }
  | { type: "shell"; value: Shell }
  | { type: "thread"; id: string; value: Thread }
  | { type: "outbox"; items: Command[] }
  | { type: "outbox.enqueued"; commandId: string; hostId: string; threadId: string }
  | { type: "outbox.rejected"; commandId: string; message: string }
  | { type: "status"; value: ConnectionStatus }
  | { type: "transport"; mode: TransportMode; hostSupported: boolean; enabled: boolean }
  | { type: "media"; ticket: string; blob: Blob | null; error?: string }
  | { type: "modules"; items: RemoteModuleItem[] }
  | { type: "module"; loaded: LoadedModule | null }
  | { type: "push"; config: HostPushConfig; note?: string | undefined }
  | { type: "access"; value: "read" | "chat" }
  | { type: "error"; message: string }
  | { type: "rtc.connect"; gen: number; allowPrivatePeers: boolean }
  | { type: "rtc.answer"; gen: number; sdp: string }
  | { type: "rtc.close"; gen: number }
  | {
      type: "rtc.request";
      id: number;
      gen: number;
      route: "exchange" | "events";
      wire: unknown;
    }
  | { type: "rtc.cancel"; id: number };

export const emptyShell: Shell = { seq: 0, projects: [], threads: [] };
export const emptyThread: Thread = { seq: 0, messages: [], cards: [], running: false };

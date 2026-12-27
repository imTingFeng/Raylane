import type { RemoteUiModuleDescriptor, RemoteUiModuleId } from "@raylane/surface-bridge";
import {
  beginPair,
  parseRemoteInvitation,
  openReply,
  sealRequest,
  verifySignedModule,
  base64url,
  fromBase64url,
  type SignedModule,
} from "@raylane/surface-bridge/remote";
import { decodeRemoteReply, encodeRemoteRequest } from "@raylane/surface-bridge/transport";
import {
  activeVaultScope,
  cacheValue,
  cached,
  deriveSigningKeyHostId,
  discard,
  eraseVault,
  findSavedHostSigningKey,
  listCachedModuleIds,
  listSavedHosts,
  purgeCachedModule,
  readCachedModule,
  removeHostConnection,
  restoreConnection,
  saveConnection,
  toHostSummary,
  writeCachedModule,
  type Connection,
  type VaultScope,
} from "./vault";
import { parseMessage } from "./markdown";
import {
  emptyShell,
  emptyThread,
  type Action,
  type Command,
  type HostPushConfig,
  type Notice,
  type RemoteModuleItem,
  type Shell,
  type Thread,
} from "./model";

declare const __RAYLANE_REMOTE_API_ORIGIN__: string;

const apiOrigin =
  typeof __RAYLANE_REMOTE_API_ORIGIN__ === "string" ? __RAYLANE_REMOTE_API_ORIGIN__ : "";
const worker = self as unknown as DedicatedWorkerGlobalScope;
const post = (notice: Notice) => worker.postMessage(notice);

let connection: Connection | undefined;
let paired = false;
let visible = true;
let selected: string | null = null;
let shell: Shell = emptyShell;
let thread: Thread = emptyThread;
let threadHead = -1;
let outbox: Command[] = [];
let stream: AbortController | undefined;
let streamThread: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let moduleGeneration = 0;
let sessionGeneration = 0;
let consecutiveFailures = 0;
let moduleCatalog: RemoteUiModuleDescriptor[] = [];
let activeModuleId: RemoteUiModuleId | null = null;
let flushing = false;
let inFlightCommandId: string | null = null;
const activeMediaControllers = new Set<AbortController>();

// Browser WebRTC P2P transport state (RTCPeerConnection lives on the window main thread;
// all E2EE/PoP keys and sealing stay strictly inside this Worker).
let rtcSupported = false;
let rtcEnabled = true;
let hostWebRtcEnabled = false;
let rtcGen = 0;
let rtcPhase: "idle" | "negotiating" | "open" = "idle";
let rtcRetryTimer: ReturnType<typeof setTimeout> | undefined;
let rtcRetryDelayMs = 15_000;
let streamViaRtc = false;
let rtcNextReqId = 0;
let rtcOpenWaiters: Array<() => void> = [];
let rtcPendingOffer:
  | {
      readonly gen: number;
      readonly resolve: (sdp: string) => void;
      readonly reject: (error: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  | undefined;
const rtcPendingExchange = new Map<
  number,
  {
    readonly resolve: (res: {
      ok: boolean;
      status: number;
      body?: ArrayBuffer | undefined;
      error?: string | undefined;
    }) => void;
    readonly reject: (error: Error) => void;
    readonly cleanup: () => void;
  }
>();
const rtcPendingStreams = new Map<
  number,
  {
    readonly controller: ReadableStreamDefaultController<string>;
    readonly cleanup: () => void;
  }
>();

function publishTransport() {
  post({
    type: "transport",
    mode: rtcPhase === "open" ? "webrtc" : "relay",
    hostSupported: hostWebRtcEnabled,
    enabled: rtcEnabled,
  });
}

function flushRtcWaiters() {
  const waiters = rtcOpenWaiters;
  rtcOpenWaiters = [];
  for (const wakeWaiter of waiters) wakeWaiter();
}

function waitForRtcReady(timeoutMs: number): Promise<void> {
  if (rtcPhase !== "negotiating") return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(finish, timeoutMs);
    rtcOpenWaiters.push(finish);
  });
}

function teardownRtc(notifyMain = true) {
  rtcGen++;
  clearTimeout(rtcRetryTimer);
  rtcRetryTimer = undefined;
  rtcPhase = "idle";
  if (rtcPendingOffer) {
    const pending = rtcPendingOffer;
    rtcPendingOffer = undefined;
    clearTimeout(pending.timer);
    pending.reject(new Error("WebRTC negotiation cancelled."));
  }
  const closedError = new Error("WebRTC connection closed.");
  for (const pending of rtcPendingExchange.values()) {
    pending.cleanup();
    pending.reject(closedError);
  }
  rtcPendingExchange.clear();
  for (const active of rtcPendingStreams.values()) {
    active.cleanup();
    try {
      active.controller.error(closedError);
    } catch {
      // Ignore already-closed stream controllers.
    }
  }
  rtcPendingStreams.clear();
  flushRtcWaiters();
  if (notifyMain) {
    post({ type: "rtc.close", gen: rtcGen });
  }
  publishTransport();
}

function scheduleRtcRetry() {
  clearTimeout(rtcRetryTimer);
  rtcRetryTimer = undefined;
  if (
    !visible ||
    !paired ||
    !connection ||
    !rtcSupported ||
    !rtcEnabled ||
    !hostWebRtcEnabled ||
    rtcPhase !== "idle"
  ) {
    return;
  }
  const delay = rtcRetryDelayMs;
  rtcRetryDelayMs = Math.min(60_000, rtcRetryDelayMs * 2);
  const targetConn = connection;
  rtcRetryTimer = setTimeout(() => {
    rtcRetryTimer = undefined;
    if (connection === targetConn) {
      void attemptRtcUpgrade(targetConn);
    }
  }, delay);
}

/** Release the old stream before resubscribing on Relay so its pending cleanup cannot block delivery. */
function fallbackToRelay(notifyMain = true) {
  const resumeStream = stream && streamViaRtc;
  if (resumeStream) abortStream();
  teardownRtc(notifyMain);
  scheduleRtcRetry();
  if (resumeStream && paired) updateStream();
}

function requestBrowserOffer(gen: number): Promise<string> {
  if (rtcPendingOffer) {
    clearTimeout(rtcPendingOffer.timer);
    rtcPendingOffer.reject(new Error("Superseded WebRTC offer."));
    rtcPendingOffer = undefined;
  }
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (rtcPendingOffer?.gen === gen) {
        rtcPendingOffer = undefined;
        reject(new Error("WebRTC offer gathering timed out."));
      }
    }, 6_000);
    rtcPendingOffer = { gen, resolve, reject, timer };
    post({ type: "rtc.connect", gen, allowPrivatePeers: true });
  });
}

async function attemptRtcUpgrade(activeConn: Connection): Promise<void> {
  if (
    !visible ||
    !paired ||
    connection !== activeConn ||
    !rtcSupported ||
    !rtcEnabled ||
    !hostWebRtcEnabled ||
    rtcPhase !== "idle"
  ) {
    return;
  }
  clearTimeout(rtcRetryTimer);
  rtcRetryTimer = undefined;
  const gen = ++rtcGen;
  rtcPhase = "negotiating";
  try {
    const offerSdp = await requestBrowserOffer(gen);
    if (gen !== rtcGen || connection !== activeConn || !paired || !visible || !rtcEnabled) return;
    const reply = await rpcFor<{ sdp: string }>(
      activeConn,
      "rtc.offer",
      { sdp: offerSdp },
      AbortSignal.timeout(12_000),
      true,
      { viaRelay: true },
    );
    if (gen !== rtcGen || connection !== activeConn || !paired || !visible || !rtcEnabled) return;
    if (!reply?.sdp) throw new Error("Host did not return a WebRTC answer.");
    post({ type: "rtc.answer", gen, sdp: reply.sdp });
  } catch {
    if (gen === rtcGen) {
      teardownRtc(true);
      scheduleRtcRetry();
    }
  }
}

function rtcExchangeRequest(
  gen: number,
  wire: unknown,
  signal: AbortSignal,
): Promise<{
  ok: boolean;
  status: number;
  body?: ArrayBuffer | undefined;
  error?: string | undefined;
}> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error("Request aborted."));
  }
  const id = ++rtcNextReqId;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const entry = rtcPendingExchange.get(id);
      if (!entry) return;
      entry.cleanup();
      post({ type: "rtc.cancel", id });
      reject(signal.reason ?? new Error("Request aborted."));
    };
    const cleanup = () => {
      rtcPendingExchange.delete(id);
      signal.removeEventListener("abort", onAbort);
    };
    rtcPendingExchange.set(id, { resolve, reject, cleanup });
    signal.addEventListener("abort", onAbort, { once: true });
    post({ type: "rtc.request", id, gen, route: "exchange", wire });
  });
}

function rtcStreamRequest(gen: number, wire: unknown, signal: AbortSignal): ReadableStream<string> {
  const id = ++rtcNextReqId;
  return new ReadableStream<string>({
    start(controller) {
      const onAbort = () => {
        const entry = rtcPendingStreams.get(id);
        if (!entry) return;
        entry.cleanup();
        post({ type: "rtc.cancel", id });
        try {
          controller.close();
        } catch {
          // Ignore already-closed controller.
        }
      };
      const cleanup = () => {
        rtcPendingStreams.delete(id);
        signal.removeEventListener("abort", onAbort);
      };
      if (signal.aborted) {
        controller.close();
        return;
      }
      rtcPendingStreams.set(id, { controller, cleanup });
      signal.addEventListener("abort", onAbort, { once: true });
      post({ type: "rtc.request", id, gen, route: "events", wire });
    },
    cancel() {
      const entry = rtcPendingStreams.get(id);
      if (entry) {
        entry.cleanup();
        post({ type: "rtc.cancel", id });
      }
    },
  });
}

class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super("Host returned " + status);
    this.status = status;
  }
}

function report(error: unknown) {
  post({ type: "error", message: error instanceof Error ? error.message : "Request failed" });
}

function status() {
  const hasQueued = outbox.some((item) => !item.stopped);
  post({
    type: "status",
    value: !visible
      ? "Sleeping"
      : consecutiveFailures >= 2
        ? "Offline (cached)"
        : hasQueued
          ? "Sending"
          : stream
            ? "Live"
            : "Idle",
  });
}

function abortStream() {
  stream?.abort();
  stream = undefined;
  streamThread = null;
  status();
}

function abortActiveMedia() {
  for (const controller of activeMediaControllers) {
    controller.abort();
  }
  activeMediaControllers.clear();
}

function requestFor(
  targetConn: Connection | undefined,
  path: string,
  body: BodyInit,
  signal: AbortSignal,
) {
  const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
  if (targetConn?.routeToken) headers.Authorization = "Bearer " + targetConn.routeToken;
  const base = targetConn?.endpointOrigin || apiOrigin;
  return fetch(base + "/v1/remote/" + path, {
    method: "POST",
    body,
    headers,
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}

function request(path: string, body: BodyInit, signal: AbortSignal) {
  return requestFor(connection, path, body, signal);
}

async function rpcFor<T>(
  activeConn: Connection,
  op: string,
  args: unknown,
  signal?: AbortSignal,
  freshProof = true,
  options?: { readonly viaRelay?: boolean },
): Promise<T> {
  const session = activeConn.session;
  const wire = await sealRequest(session, op, args);
  const timeoutSignal = AbortSignal.timeout(12000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  if (!options?.viaRelay && rtcPhase === "open" && connection === activeConn) {
    const activeGen = rtcGen;
    try {
      const rtcRes = await rtcExchangeRequest(activeGen, wire, combinedSignal);
      if (rtcRes.ok && rtcRes.body) {
        const reply = decodeRemoteReply(new Uint8Array(rtcRes.body));
        return (await openReply(session, wire, reply)) as T;
      }
      if (rtcRes.status >= 400) {
        if (
          rtcRes.status === 401 &&
          paired &&
          freshProof &&
          connection === activeConn &&
          !signal?.aborted
        ) {
          return rpcFor<T>(activeConn, op, args, signal, false, options);
        }
        if (
          (rtcRes.status === 401 || (op === "hb" && rtcRes.status === 403)) &&
          paired &&
          connection === activeConn
        ) {
          paired = false;
          teardownRtc(true);
          post({
            type: "locked",
            reason: "Host access unavailable. Reconnect to verify this device.",
          });
          worker.close();
        }
        throw new HttpError(rtcRes.status);
      }
      throw new Error(rtcRes.error || "WebRTC transport unavailable.");
    } catch (error) {
      if (error instanceof HttpError || signal?.aborted) throw error;
      // Seamless automatic failover to Relay E2EE with a fresh PoP nonce and same commandId.
      if (rtcGen === activeGen) fallbackToRelay();
      return rpcFor<T>(activeConn, op, args, signal, true, { viaRelay: true });
    }
  }

  const response = await requestFor(
    activeConn,
    "exchange",
    encodeRemoteRequest(wire),
    combinedSignal,
  );
  if (!response.ok) {
    // A browser may retry an interrupted fetch with its old nonce. Re-sign once with the same command ID.
    if (
      response.status === 401 &&
      paired &&
      freshProof &&
      connection === activeConn &&
      !signal?.aborted
    ) {
      return rpcFor<T>(activeConn, op, args, signal, false, options);
    }
    if (
      (response.status === 401 || (op === "hb" && response.status === 403)) &&
      paired &&
      connection === activeConn
    ) {
      paired = false;
      teardownRtc(true);
      post({ type: "locked", reason: "Host access unavailable. Reconnect to verify this device." });
      worker.close();
    }
    throw new HttpError(response.status);
  }
  const reply = decodeRemoteReply(new Uint8Array(await response.arrayBuffer()));
  return (await openReply(session, wire, reply)) as T;
}

async function rpc<T>(op: string, args: unknown, freshProof = true): Promise<T> {
  if (!connection) throw new Error("Pair with the host first.");
  return rpcFor<T>(connection, op, args, undefined, freshProof);
}

let queue: Promise<void> = Promise.resolve();
function enqueue(work: () => Promise<void>) {
  queue = queue.then(work).catch(report);
}

let refreshPending = false;
function wake() {
  if (refreshPending || !paired || !visible) return;
  refreshPending = true;
  enqueue(async () => {
    try {
      await refresh();
    } finally {
      refreshPending = false;
      schedule();
    }
  });
}

function schedule() {
  clearTimeout(timer);
  if (!visible || !paired) return;
  const hasRetry = outbox.some((item) => !item.stopped);
  const delay = hasRetry ? Math.min(12000, 3000 * Math.max(1, consecutiveFailures)) : 12000;
  timer = setTimeout(wake, delay);
}

async function publishHosts() {
  if (connection?.tier === 0) {
    post({ type: "hosts", items: [toHostSummary(connection)], activeHostId: connection.hostId });
    return;
  }
  const { items, activeHostId } = await listSavedHosts();
  post({ type: "hosts", items, activeHostId: connection?.hostId ?? activeHostId });
}

async function publishModules() {
  const hostId = connection?.hostId ?? "";
  const cachedIds =
    connection && connection.tier > 0 ? new Set(await listCachedModuleIds(hostId)) : new Set();
  const items: RemoteModuleItem[] = moduleCatalog.map((entry) => ({
    ...entry,
    cached: cachedIds.has(entry.id),
  }));
  post({ type: "modules", items });
}

async function refreshThread(history = false) {
  const id = selected;
  if (!id || !visible) return;
  const args = history
    ? { threadId: id, historyCursor: thread.historyCursor }
    : { threadId: id, ...(thread === emptyThread ? {} : { afterSequence: thread.seq }) };
  const data = await rpc<Thread & { unchanged?: boolean; delta?: boolean }>("sync.thread", args);
  if (id !== selected || !visible) return;
  if (data.unchanged) {
    // A restored snapshot can already be current, but a new worker has no live subscription.
    updateStream();
    return;
  }
  const messages = history
    ? [...data.messages, ...thread.messages]
    : data.delta
      ? [...thread.messages, ...data.messages]
      : data.messages;
  const byId = new Map(messages.map((message) => [message.id, message]));
  thread = {
    ...(history ? thread : data),
    messages: Array.from(byId.values()),
    cards: history ? thread.cards : (data.cards ?? thread.cards),
    historyCursor: (data.delta ? thread.historyCursor : data.historyCursor) ?? null,
    ...(data.model !== undefined
      ? { model: data.model }
      : thread.model !== undefined
        ? { model: thread.model }
        : {}),
    ...(data.coordinator !== undefined
      ? { coordinator: data.coordinator }
      : thread.coordinator !== undefined
        ? { coordinator: thread.coordinator }
        : {}),
    ...(data.runtimeMode !== undefined
      ? { runtimeMode: data.runtimeMode }
      : thread.runtimeMode !== undefined
        ? { runtimeMode: thread.runtimeMode }
        : {}),
    ...(data.interactionMode !== undefined
      ? { interactionMode: data.interactionMode }
      : thread.interactionMode !== undefined
        ? { interactionMode: thread.interactionMode }
        : {}),
  };
  // Keep the latest 1000 text messages in the incremental cache while preserving server cursors on screen.
  if (thread.messages.length <= 1000) await cacheValue("thread:" + id, thread);
  publishThread(id);
  updateStream();
}

function publishThread(id: string) {
  post({ type: "thread", id, value: { ...thread, messages: thread.messages.map(parseMessage) } });
}

async function refresh() {
  if (!visible || !paired) return;
  await flush();
  try {
    const head = await rpc<{ seq: number; av?: number }>("hb", {});
    consecutiveFailures = 0;
    const approvalChanged = (head.av ?? 0) !== (shell.approvalVersion ?? 0);
    if (head.seq !== shell.seq || approvalChanged || shell === emptyShell) {
      const result = await rpc<
        Shell & { unchanged?: boolean; delta?: boolean; removedThreadIds?: string[] }
      >(
        "sync.shell",
        shell === emptyShell || approvalChanged
          ? {}
          : { afterSequence: shell.seq, afterApprovalVersion: shell.approvalVersion ?? 0 },
      );
      if (!result.unchanged) {
        if (result.delta) {
          const rows = new Map(shell.threads.map((row) => [row.id, row]));
          for (const row of result.threads) rows.set(row.id, row);
          for (const id of result.removedThreadIds ?? []) rows.delete(id);
          shell = {
            ...shell,
            ...result,
            threads: Array.from(rows.values()),
          };
        } else shell = result;
        post({ type: "shell", value: shell });
        await cacheValue("shell", shell);
      }
    }
    if (selected && head.seq !== threadHead) {
      await refreshThread();
      threadHead = head.seq;
    }
    status();
    updateStream();
  } catch (error) {
    if (!paired) return;
    if (!(error instanceof HttpError) || error.status === 429 || error.status >= 500) {
      consecutiveFailures++;
      status();
      return;
    }
    throw error;
  }
}

function updateStream() {
  const id = selected;
  if (!id || !visible || !thread.running) {
    if (stream) abortStream();
    return;
  }
  if (streamThread === id) return;
  abortStream();
  const abort = new AbortController();
  stream = abort;
  streamThread = id;
  status();
  void readStream(id, abort.signal)
    .catch((error) => {
      if (!abort.signal.aborted && !(error instanceof TypeError)) report(error);
    })
    .finally(() => {
      if (stream === abort) {
        stream = undefined;
        streamThread = null;
        status();
        schedule();
      }
    });
}

async function readStream(id: string, signal: AbortSignal) {
  if (!connection) return;
  const session = connection.session;
  const wire = await sealRequest(session, "stream.thread", {
    threadId: id,
    afterSequence: thread.seq,
  });
  let reader: ReadableStreamDefaultReader<string>;
  if (rtcPhase === "open") {
    streamViaRtc = true;
    reader = rtcStreamRequest(rtcGen, wire, signal).getReader();
  } else {
    streamViaRtc = false;
    const response = await request("events", JSON.stringify(wire), signal);
    if (!response.ok || !response.body) throw new HttpError(response.status);
    reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  }
  let buffer = "";
  let latest = thread.seq;
  let queued = false;
  function apply() {
    if (queued || signal.aborted || selected !== id || latest <= thread.seq) return;
    queued = true;
    enqueue(async () => {
      const seq = latest;
      try {
        if (!signal.aborted) await refreshThread();
      } finally {
        queued = false;
        if (seq < latest) apply();
      }
    });
  }
  try {
    while (!signal.aborted) {
      const part = await reader.read();
      if (part.done) break;
      buffer += part.value;
      if (buffer.length > 1024 * 1024) throw new Error("Stream frame too large.");
      let split = buffer.indexOf("\n");
      while (split !== -1) {
        const line = buffer.slice(0, split).trimEnd();
        buffer = buffer.slice(split + 1);
        if (line.startsWith("data:")) {
          const event = (await openReply(session, wire, JSON.parse(line.slice(5)))) as {
            seq: number;
          };
          if (Number.isSafeInteger(event.seq)) {
            latest = Math.max(event.seq, latest);
            apply();
          }
        }
        split = buffer.indexOf("\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    while (visible && paired) {
      const command = outbox.find((item) => !item.stopped);
      if (!command) return;
      if (inFlightCommandId === command.args.commandId) return;
      inFlightCommandId = command.args.commandId;
      command.attempts = (command.attempts ?? 0) + 1;
      command.state = command.attempts > 1 ? "retrying" : "sending";
      command.lastError = undefined;
      post({ type: "outbox", items: outbox.map((item) => ({ ...item })) });
      status();
      try {
        await rpc(command.op, command.args);
        consecutiveFailures = 0;
      } catch (error) {
        if (!paired) return;
        if (!(error instanceof HttpError) || error.status === 429 || error.status >= 500) {
          consecutiveFailures++;
          command.state = "retrying";
          command.lastError = "Network unavailable; will retry safely with same command ID.";
          await cacheValue("outbox", outbox);
          post({ type: "outbox", items: outbox.map((item) => ({ ...item })) });
          status();
          schedule();
          return;
        }
        command.stopped = true;
        command.state = "stopped";
        command.lastError = error instanceof Error ? error.message : "Host rejected request.";
        await cacheValue("outbox", outbox);
        post({ type: "outbox", items: outbox.map((item) => ({ ...item })) });
        report(error);
        continue;
      } finally {
        inFlightCommandId = null;
      }
      outbox = outbox.filter((item) => item.args.commandId !== command.args.commandId);
      await cacheValue("outbox", outbox);
      post({ type: "outbox", items: outbox.map((item) => ({ ...item })) });
      status();
    }
  } finally {
    flushing = false;
  }
}

function resetHostSessionView() {
  clearTimeout(timer);
  abortStream();
  abortActiveMedia();
  teardownRtc(true);
  hostWebRtcEnabled = false;
  rtcRetryDelayMs = 15_000;
  publishTransport();
  sessionGeneration++;
  moduleGeneration++;
  activeModuleId = null;
  moduleCatalog = [];
  selected = null;
  threadHead = -1;
  consecutiveFailures = 0;
  shell = emptyShell;
  thread = emptyThread;
  outbox = [];
  downloads.length = 0;
  post({ type: "module", loaded: null });
}

async function probeHostCapabilitiesAndRtc(activeConn: Connection, gen: number): Promise<void> {
  try {
    const info = await rpcFor<{
      access?: "read" | "chat" | "full";
      webRtcEnabled?: boolean;
    }>(activeConn, "host.info", {}, AbortSignal.timeout(4_000), true, { viaRelay: true });
    if (sessionGeneration !== gen || connection !== activeConn) return;
    post({ type: "access", value: info?.access === "read" ? "read" : "chat" });
    hostWebRtcEnabled = info?.webRtcEnabled === true;
    publishTransport();
    if (rtcSupported && rtcEnabled && hostWebRtcEnabled && rtcPhase === "idle") {
      rtcRetryDelayMs = 15_000;
      void attemptRtcUpgrade(activeConn);
      // Brief direct-first window so initial sync runs over P2P when ICE completes quickly.
      await waitForRtcReady(1_500);
    }
  } catch {
    // Keep Relay active if capability probe fails transiently.
  }
}

async function ready() {
  if (!connection) throw new Error("Open a pairing link.");
  const activeConn = connection;
  const gen = sessionGeneration;
  paired = true;
  consecutiveFailures = 0;
  post({ type: "paired", tier: activeConn.tier, host: toHostSummary(activeConn) });
  await publishHosts();
  if (sessionGeneration !== gen || connection !== activeConn) return;
  shell = (await cached<Shell>("shell")) ?? emptyShell;
  post({ type: "shell", value: shell });
  outbox = (await cached<Command[]>("outbox")) ?? [];
  post({ type: "outbox", items: outbox.map((item) => ({ ...item })) });
  publishTransport();
  await probeHostCapabilitiesAndRtc(activeConn, gen);
  if (sessionGeneration !== gen || connection !== activeConn) return;
  schedule();
  wake();
  // Discover optional on-demand modules and push config lazily without delaying shell paint.
  void rpcFor<{ modules: RemoteUiModuleDescriptor[] }>(activeConn, "module.list", {})
    .then(async (res) => {
      if (sessionGeneration !== gen || connection !== activeConn) return;
      moduleCatalog = res.modules ?? [];
      await publishModules();
    })
    .catch(() => undefined);
  void rpcFor<HostPushConfig>(activeConn, "push.config", {})
    .then((config) => {
      if (sessionGeneration !== gen || connection !== activeConn) return;
      post({ type: "push", config });
    })
    .catch(() => undefined);
}

function matchesExpectedHost(expectedHostId?: string): boolean {
  if (!expectedHostId) return true;
  return Boolean(connection && connection.hostId === expectedHostId);
}

async function handle(action: Action) {
  switch (action.type) {
    case "hosts.list": {
      await publishHosts();
      return;
    }
    case "begin": {
      const raw = action.fragment.trim();
      const page = /^https?:\/\//iu.test(raw) ? new URL(raw) : null;
      // The static PWA can have a dedicated API origin. An explicit invite API takes precedence.
      const link = apiOrigin && page?.origin === self.location.origin ? page.hash : raw;
      const { invite, endpointOrigin, routeToken, environmentId, hostLabel } =
        parseRemoteInvitation(link, apiOrigin || self.location.origin);
      if (invite.expiresAt <= Date.now()) throw new Error("The pairing link expired.");
      const result = await beginPair(invite);
      if (action.tier === 0 || action.replaceAll) {
        resetHostSessionView();
        paired = false;
        await eraseVault();
      }
      const label = hostLabel || new URL(endpointOrigin).host;
      // Always derive default local identity from the SHA-256 digest of the full Ed25519 SPKI key
      // so distinct hosts never collide on the common SPKI header prefix.
      const hostId = environmentId || (await deriveSigningKeyHostId(invite.signingKey));
      const existingSigningKey =
        action.tier > 0 ? await findSavedHostSigningKey(hostId) : undefined;
      const keyReplaced = Boolean(existingSigningKey && existingSigningKey !== invite.signingKey);
      resetHostSessionView();
      paired = false;
      connection = {
        hostId,
        label,
        endpointOrigin,
        ...(environmentId ? { environmentId } : {}),
        addedAt: Date.now(),
        session: result.session,
        routeToken,
        tier: action.tier,
      };
      const res = await request(
        "exchange",
        JSON.stringify(result.hello),
        AbortSignal.timeout(12000),
      );
      if (!res.ok) throw new HttpError(res.status);
      post({
        type: "sas",
        value: result.sas,
        hostLabel: label,
        ...(keyReplaced ? { keyReplaced: true } : {}),
      });
      return;
    }
    case "confirm": {
      if (!connection) return;
      try {
        await rpc("pair.confirm", { sas: action.sas });
      } catch (error) {
        if (error instanceof HttpError && error.status === 409)
          throw new Error("Confirm the matching digits on the host, then try again.");
        throw error;
      }
      if (connection.tier === 0) {
        await eraseVault();
      } else {
        await saveConnection(connection);
      }
      await ready();
      return;
    }
    case "resume": {
      resetHostSessionView();
      connection = await restoreConnection(action.hostId);
      await ready();
      return;
    }
    case "host.switch": {
      if (connection?.hostId === action.hostId && paired) return;
      if (connection?.tier === 0) {
        throw new Error("Private tab sessions cannot switch to persisted hosts.");
      }
      resetHostSessionView();
      paired = false;
      connection = await restoreConnection(action.hostId);
      await ready();
      return;
    }
    case "host.forget": {
      const wasActive = connection?.hostId === action.hostId;
      const remaining = await removeHostConnection(action.hostId);
      if (remaining === 0) {
        resetHostSessionView();
        paired = false;
        connection = undefined;
        post({ type: "host.removed", hostId: action.hostId, items: [], activeHostId: null });
        post({ type: "locked", reason: "Saved device removed." });
        return;
      }
      if (wasActive) {
        resetHostSessionView();
        paired = false;
        connection = await restoreConnection();
        await ready();
      } else {
        const { items, activeHostId } = await listSavedHosts();
        post({
          type: "host.removed",
          hostId: action.hostId,
          items,
          activeHostId: connection?.hostId ?? activeHostId,
        });
      }
      return;
    }
    case "forget":
      resetHostSessionView();
      paired = false;
      connection = undefined;
      await eraseVault();
      post({ type: "hosts", items: [], activeHostId: null });
      post({ type: "locked", reason: "Saved device removed." });
      return;
    case "select": {
      if (!matchesExpectedHost(action.hostId)) return;
      const id = action.id;
      if (id !== selected) return;
      thread = id ? ((await cached<Thread>("thread:" + id)) ?? emptyThread) : emptyThread;
      if (id === selected && id && matchesExpectedHost(action.hostId)) {
        publishThread(id);
        await refreshThread();
      }
      return;
    }
    case "resolve-write": {
      if (!matchesExpectedHost(action.hostId)) {
        throw new Error("Active host changed; ignored stale write action.");
      }
      const item = outbox.find((c) => c.args.commandId === action.id);
      if (!item) return;
      if (action.retry) {
        item.stopped = false;
        item.state = "queued";
        item.lastError = undefined;
      } else {
        outbox = outbox.filter((c) => c !== item);
      }
      await cacheValue("outbox", outbox);
      post({ type: "outbox", items: outbox.map((entry) => ({ ...entry })) });
      await refresh();
      return;
    }
    case "newThread":
    case "sendFiles": {
      const { commandId, hostId } = action;
      const conn = connection;
      try {
        if (!paired || !conn || conn.hostId !== hostId)
          throw new Error("Host changed. Please try again.");
        if (action.type === "newThread") {
          const { projectId } = action;
          const reply = await rpcFor<{ threadId: string; title: string; projectId: string }>(
            conn,
            "thread.create",
            { projectId, commandId, source: "web" },
          );
          if (!reply.threadId || reply.projectId !== projectId)
            throw new Error("Host did not confirm the new conversation.");
          if (!shell.threads.some((t) => t.id === reply.threadId)) {
            shell = {
              ...shell,
              threads: [
                {
                  id: reply.threadId,
                  title: reply.title || "New thread",
                  running: false,
                  projectId,
                  updatedAtMs: Date.now(),
                },
                ...shell.threads,
              ],
            };
            post({ type: "shell", value: shell });
          }
          post({ type: "created", commandId, threadId: reply.threadId });
        } else {
          const { files, text, threadId } = action;
          const checkTarget = () => {
            if (connection !== conn || selected !== threadId || !paired)
              throw new Error("Conversation changed. Retry in the original conversation.");
          };
          const attachmentIds: string[] = [];
          const total = files.reduce((n, file) => n + file.size, 0);
          if (!total) throw new Error("Select a non-empty file.");
          let uploaded = 0;
          // Each encrypted request must fit the relay envelope even after base64 expansion.
          const chunkSize = 128 * 1024;
          for (const file of files) {
            const uploadId = crypto.randomUUID();
            const totalChunks = Math.ceil(file.size / chunkSize);
            for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
              checkTarget();
              const data = await file
                .slice(chunkIndex * chunkSize, (chunkIndex + 1) * chunkSize)
                .arrayBuffer();
              const part = await rpcFor<{ completed: boolean; attachmentId?: string }>(
                conn,
                "media.upload",
                {
                  uploadId,
                  fileName: file.name,
                  mimeType: file.type || "application/octet-stream",
                  totalBytes: file.size,
                  chunkIndex,
                  totalChunks,
                  dataBase64: base64url(data),
                },
              );
              if (chunkIndex === totalChunks - 1) {
                if (!part.completed || !part.attachmentId)
                  throw new Error("Upload was not confirmed.");
                attachmentIds.push(part.attachmentId);
              }
              uploaded += data.byteLength;
              post({ type: "upload", commandId, progress: Math.floor((uploaded / total) * 100) });
            }
          }
          checkTarget();
          await rpcFor(conn, "message.send", {
            threadId,
            commandId,
            text,
            attachmentIds,
            source: "web",
          });
          post({ type: "filesSent", commandId });
          threadHead = -1;
        }
        wake();
      } catch (e) {
        post({
          type: "writeFailed",
          commandId,
          message: e instanceof Error ? e.message : "Request failed. Please retry.",
        });
      }
      return;
    }
    case "write": {
      const commandId = action.command.args.commandId;
      const rejectWrite = (message: string) => {
        post({ type: "outbox.rejected", commandId, message });
      };
      if (!paired || !connection) {
        rejectWrite("Pair before sending.");
        return;
      }
      if (!matchesExpectedHost(action.hostId)) {
        rejectWrite("Active host changed before this message could be queued.");
        return;
      }
      if (!outbox.some((item) => item.args.commandId === commandId) && outbox.length >= 100) {
        rejectWrite("Outbox is full. Reconnect before sending more.");
        return;
      }
      const nextOutbox = outbox.some((item) => item.args.commandId === commandId)
        ? outbox
        : [
            ...outbox,
            {
              ...action.command,
              state: "queued" as const,
              attempts: 0,
              queuedAt: Date.now(),
            },
          ];
      try {
        await cacheValue("outbox", nextOutbox);
      } catch (error) {
        rejectWrite(error instanceof Error ? error.message : "Could not persist queued command.");
        return;
      }
      outbox = nextOutbox;
      post({
        type: "outbox.enqueued",
        commandId,
        hostId: connection.hostId,
        threadId: action.command.args.threadId ?? "",
      });
      post({ type: "outbox", items: outbox.map((entry) => ({ ...entry })) });
      status();
      await refresh();
      return;
    }
    case "history":
      if (!matchesExpectedHost(action.hostId)) return;
      if (thread.historyCursor) await refreshThread(true);
      return;
    case "refresh":
      wake();
      return;
    case "visible":
      if (visible) {
        if (
          paired &&
          connection &&
          rtcSupported &&
          rtcEnabled &&
          hostWebRtcEnabled &&
          rtcPhase === "idle"
        ) {
          rtcRetryDelayMs = 15_000;
          void attemptRtcUpgrade(connection);
        }
        wake();
      }
      return;
    case "media":
      return;
    case "module.list": {
      if (!connection || !paired) return;
      const res = await rpc<{ modules: RemoteUiModuleDescriptor[] }>("module.list", {});
      moduleCatalog = res.modules ?? [];
      await publishModules();
      return;
    }
    case "module": {
      if (!matchesExpectedHost(action.hostId)) {
        throw new Error("Active host changed; ignored stale module action.");
      }
      const generation = moduleGeneration;
      const capturedGen = sessionGeneration;
      const targetId: RemoteUiModuleId = action.moduleId ?? activeModuleId ?? "ui.quick-commands";
      if (!action.open) {
        activeModuleId = null;
        await discard("module");
        if (connection) await purgeCachedModule(connection.hostId, targetId);
        await publishModules();
        return;
      }
      if (!connection || !paired) throw new Error("Pair before opening modules.");
      const activeConn = connection;
      const allowCache = activeConn.tier > 0;
      const catalogEntry = moduleCatalog.find((entry) => entry.id === targetId);

      const verifyBundleForTarget = async (
        candidate: SignedModule,
        checkCatalog: boolean,
      ): Promise<Uint8Array<ArrayBuffer>> => {
        const verifiedBytes = await verifySignedModule(activeConn.session.signingKey, candidate);
        if (candidate.manifest.pluginId !== targetId) {
          throw new Error(
            `Signed module manifest (${candidate.manifest.pluginId}) does not match requested module (${targetId}).`,
          );
        }
        if (checkCatalog && catalogEntry) {
          const entryAsset = candidate.manifest.assets.find(
            (a) => a.path === candidate.manifest.entryPath,
          );
          if (
            candidate.manifest.version !== catalogEntry.version ||
            entryAsset?.sha256 !== catalogEntry.sha256
          ) {
            throw new Error("Cached module is obsolete against the authenticated host catalog.");
          }
        }
        return verifiedBytes;
      };

      let fromCache = false;
      let bundle = allowCache ? await readCachedModule(activeConn.hostId, targetId) : undefined;
      let bytes: Uint8Array<ArrayBuffer> | undefined;
      if (bundle) {
        try {
          bytes = await verifyBundleForTarget(bundle, true);
          fromCache = true;
        } catch {
          await purgeCachedModule(activeConn.hostId, targetId);
          bundle = undefined;
        }
      }
      if (!bundle || !bytes) {
        bundle = await rpcFor<SignedModule>(activeConn, "module.load", { moduleId: targetId });
        bytes = await verifyBundleForTarget(bundle, false);
        fromCache = false;
      }
      if (
        generation !== moduleGeneration ||
        capturedGen !== sessionGeneration ||
        connection !== activeConn
      ) {
        return;
      }
      if (allowCache && !fromCache) {
        await writeCachedModule(activeConn.hostId, targetId, bundle);
      }
      activeModuleId = targetId;
      await publishModules();
      post({
        type: "module",
        loaded: {
          moduleId: targetId,
          version: bundle.manifest.version,
          bytes,
          fromCache,
        },
      });
      return;
    }
    case "push.config": {
      if (!connection || !paired) return;
      const config = await rpc<HostPushConfig>("push.config", {});
      post({ type: "push", config });
      return;
    }
    case "push.subscribe": {
      if (!connection || !paired) throw new Error("Pair before enabling notifications.");
      if (!matchesExpectedHost(action.hostId)) {
        throw new Error("Active host changed before push registration completed.");
      }
      await rpc("push.subscribe", { subscription: action.subscription });
      const config = await rpc<HostPushConfig>("push.config", {});
      post({
        type: "push",
        config,
        note: config.subscribed
          ? "Redacted Web Push subscription registered with host."
          : "Host did not confirm push registration.",
      });
      return;
    }
    case "push.unsubscribe": {
      if (!connection || !paired || !matchesExpectedHost(action.hostId)) return;
      await rpc("push.unsubscribe", action.endpoint ? { endpoint: action.endpoint } : {});
      const config = await rpc<HostPushConfig>("push.config", {});
      post({ type: "push", config, note: "Push notifications disabled." });
      return;
    }
  }
}

type MediaAction = Extract<Action, { type: "media" }>;
type Chunk = { data: string; index: number; total: number; mimeType: string };
const downloads: MediaAction[] = [];
let downloading = 0;

async function loadMedia(action: MediaAction) {
  const { ticket, attachmentId, original } = action;
  const capturedGen = sessionGeneration;
  const capturedConn = connection;
  const capturedScope: VaultScope | undefined = activeVaultScope();
  const id = action.threadId ?? selected;
  const key = JSON.stringify(["media", attachmentId, original]);
  const controller = new AbortController();
  activeMediaControllers.add(controller);

  const isStillCurrent = () =>
    !controller.signal.aborted &&
    paired &&
    visible &&
    sessionGeneration === capturedGen &&
    connection === capturedConn &&
    Boolean(capturedConn) &&
    (!action.hostId || capturedConn!.hostId === action.hostId) &&
    id !== null &&
    id === selected;

  try {
    if (!isStillCurrent() || !capturedConn) throw new Error("Conversation closed.");
    const allowCache = Boolean(
      capturedConn.tier >= (original ? 2 : 1) && capturedScope !== undefined,
    );
    let chunks: Chunk[] | undefined;
    if (allowCache && capturedScope) chunks = await cached<Chunk[]>(key, capturedScope);
    if (!isStillCurrent()) throw new Error("Conversation closed.");
    if (!chunks) {
      chunks = [];
      let total = 1;
      for (let index = 0; index < total; index++) {
        if (!isStillCurrent()) throw new Error("Conversation closed.");
        const chunk = await rpcFor<Chunk>(
          capturedConn,
          original ? "media.chunk" : "media.thumb",
          {
            attachmentId,
            index,
          },
          controller.signal,
        );
        if (!isStillCurrent()) throw new Error("Conversation closed.");
        const allowedMime = original
          ? /^(?:image\/(?:png|jpeg|gif|webp|avif)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|text\/(?:csv|plain|markdown)|application\/octet-stream)$/u.test(
              chunk.mimeType,
            )
          : /^image\/(?:png|jpeg|gif|webp|avif)$/u.test(chunk.mimeType);
        if (
          chunk.index !== index ||
          !Number.isSafeInteger(chunk.total) ||
          chunk.total < 1 ||
          chunk.total > 256 ||
          (index > 0 && chunk.total !== total) ||
          !allowedMime ||
          chunk.data.length > (original ? 87382 : 54614)
        )
          throw new Error("Unsupported media.");
        chunks.push(chunk);
        total = chunk.total;
      }
      if (!isStillCurrent()) throw new Error("Conversation closed.");
      if (allowCache && capturedScope) {
        await cacheValue(key, chunks, capturedScope);
      }
    }
    if (!isStillCurrent()) throw new Error("Conversation closed.");
    post({
      type: "media",
      ticket,
      blob: new Blob(
        chunks.map((c) => fromBase64url(c.data)),
        { type: chunks[0]!.mimeType },
      ),
    });
  } catch (error) {
    post({
      type: "media",
      ticket,
      blob: null,
      error: error instanceof Error ? error.message : "Image unavailable.",
    });
  } finally {
    activeMediaControllers.delete(controller);
  }
}

function nextMedia() {
  const job = downloads.shift();
  if (!job) return;
  downloading++;
  void loadMedia(job).finally(() => {
    downloading--;
    nextMedia();
  });
}

worker.onmessage = (event: MessageEvent<Action>) => {
  const action = event.data;
  // Handle WebRTC main-thread bridge replies synchronously so in-flight RPCs never deadlock on `queue`.
  if (action.type === "rtc.pref") {
    if (typeof action.supported === "boolean") rtcSupported = action.supported;
    rtcEnabled = action.enabled;
    if (!rtcEnabled) {
      fallbackToRelay();
    } else {
      publishTransport();
      if (paired && connection && visible && rtcSupported && rtcPhase === "idle") {
        rtcRetryDelayMs = 15_000;
        if (hostWebRtcEnabled) {
          void attemptRtcUpgrade(connection);
        } else {
          void probeHostCapabilitiesAndRtc(connection, sessionGeneration);
        }
      }
    }
    return;
  }
  if (action.type === "rtc.offer") {
    if (rtcPendingOffer && rtcPendingOffer.gen === action.gen) {
      const pending = rtcPendingOffer;
      rtcPendingOffer = undefined;
      clearTimeout(pending.timer);
      if (action.sdp) {
        pending.resolve(action.sdp);
      } else {
        pending.reject(new Error(action.error || "WebRTC offer failed."));
      }
    }
    return;
  }
  if (action.type === "rtc.state") {
    if (action.gen !== rtcGen) return;
    if (action.state === "open") {
      rtcPhase = "open";
      rtcRetryDelayMs = 15_000;
      clearTimeout(rtcRetryTimer);
      rtcRetryTimer = undefined;
      flushRtcWaiters();
      publishTransport();
      if (stream && !streamViaRtc) {
        abortStream();
        updateStream();
      }
    } else {
      fallbackToRelay(false);
    }
    return;
  }
  if (action.type === "rtc.response") {
    const entry = rtcPendingExchange.get(action.id);
    if (entry) {
      entry.cleanup();
      entry.resolve({
        ok: action.ok,
        status: action.status,
        body: action.body,
        error: action.error,
      });
    }
    return;
  }
  if (action.type === "rtc.chunk") {
    const active = rtcPendingStreams.get(action.id);
    if (active) {
      try {
        active.controller.enqueue(action.text);
      } catch {
        active.cleanup();
      }
    }
    return;
  }
  if (action.type === "rtc.end") {
    const active = rtcPendingStreams.get(action.id);
    if (active) {
      if (action.error && !action.status) {
        fallbackToRelay();
        return;
      }
      active.cleanup();
      try {
        if (action.error) {
          active.controller.error(new Error(action.error));
        } else {
          active.controller.close();
        }
      } catch {
        // Ignore already-closed stream controllers.
      }
    }
    return;
  }
  if (action.type === "media") {
    if (action.hostId && connection?.hostId !== action.hostId) {
      post({ type: "media", ticket: action.ticket, blob: null, error: "Host changed." });
      return;
    }
    if (downloads.length >= 32) {
      post({ type: "media", ticket: action.ticket, blob: null, error: "Image queue is full." });
      return;
    }
    downloads.push(action);
    if (downloading < 2) nextMedia();
    return;
  }
  // Cancel long-lived transports immediately, even while a previous RPC is waiting on a weak network.
  if (action.type === "host.switch") {
    abortStream();
    abortActiveMedia();
    teardownRtc(true);
  }
  if (action.type === "select") {
    if (!action.hostId || connection?.hostId === action.hostId) {
      threadHead = -1;
      selected = action.id;
      abortStream();
    }
  }
  if (action.type === "visible") {
    visible = action.active;
    if (!visible) {
      clearTimeout(timer);
      abortStream();
      abortActiveMedia();
      teardownRtc(true);
    }
    status();
  }
  if (action.type === "module" && !action.open) {
    moduleGeneration++;
    post({ type: "module", loaded: null });
  }
  enqueue(() => handle(action));
};

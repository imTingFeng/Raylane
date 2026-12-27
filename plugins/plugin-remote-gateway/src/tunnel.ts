// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off extendsNativeError:off -- Host-side E2EE multiplexed loopback TCP tunnel with resumable replay and credit flow control.
import type * as NodeNet from "node:net";
import {
  TUNNEL_INITIAL_STREAM_WINDOW,
  TUNNEL_MAX_BATCH_BYTES,
  TUNNEL_MAX_BATCH_FRAMES,
  TUNNEL_MAX_FRAME_BYTES,
  TUNNEL_MAX_REPLAY_BYTES,
  TUNNEL_MAX_REPLAY_FRAMES,
  TUNNEL_MAX_STREAMS,
  base64ToBytes,
  bytesToBase64,
  isValidTunnelSessionId,
  isValidTunnelStreamId,
  type TunnelBootstrapReply,
  type TunnelDownFrame,
  type TunnelPushParams,
  type TunnelPushReply,
  type TunnelStreamParams,
  type TunnelUpFrame,
} from "@raylane/surface-bridge/tunnel";

export interface GatewayTunnelContext {
  readonly deviceId: string;
  readonly access?: "read" | "chat" | "full";
  readonly signal: AbortSignal;
}

export interface GatewayTunnelAdapter {
  /** Dials the host's own local Raylane server loopback socket (never client-chosen targets). */
  readonly dial: (signal: AbortSignal) => Promise<NodeNet.Socket>;
  readonly issueBootstrap?: (context: GatewayTunnelContext) => Promise<TunnelBootstrapReply>;
  readonly maxStreams?: number;
  readonly maxReplayBytes?: number;
  readonly idleTtlMs?: number;
  readonly initialStreamWindow?: number;
}

interface QueuedReplayEntry {
  readonly seq: number;
  readonly approxBytes: number;
  readonly frame: TunnelDownFrame;
}

interface HostStream {
  readonly streamId: number;
  socket: NodeNet.Socket | null;
  pendingWrites: Array<Uint8Array | "eof">;
  writeReady: PromiseWithResolvers<void> | null;
  credit: number;
  paused: boolean;
  eofEmitted: boolean;
  closed: boolean;
}

function releaseHostWrites(stream: HostStream): void {
  stream.writeReady?.resolve();
  stream.writeReady = null;
}

interface DeviceTunnelSession {
  readonly deviceId: string;
  readonly tunnelSessionId: string;
  readonly abort: AbortController;
  readonly streams: Map<number, HostStream>;
  readonly replay: QueuedReplayEntry[];
  replayBytes: number;
  lastSeq: number;
  evictedUpToSeq: number;
  lastAppliedPushSeq: number;
  readerCounter: number;
  activeReaderId: number;
  waiter: (() => void) | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
  destroyed: boolean;
}

const DEFAULT_IDLE_TTL_MS = 60_000;
const MAX_CREDIT_INCREMENT = 1024 * 1024;
const MAX_PENDING_WRITE_BYTES = 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export class TunnelProtocolError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function parsePushParams(raw: unknown): TunnelPushParams {
  if (!isRecord(raw)) throw new TunnelProtocolError(400, "Invalid tunnel push payload.");
  if (!isValidTunnelSessionId(raw.tunnelSessionId)) {
    throw new TunnelProtocolError(400, "Invalid tunnelSessionId.");
  }
  if (typeof raw.pushSeq !== "number" || !Number.isSafeInteger(raw.pushSeq) || raw.pushSeq < 1) {
    throw new TunnelProtocolError(400, "Invalid pushSeq.");
  }
  if (typeof raw.ackSeq !== "number" || !Number.isSafeInteger(raw.ackSeq) || raw.ackSeq < 0) {
    throw new TunnelProtocolError(400, "Invalid ackSeq.");
  }
  let credits: Array<readonly [number, number]> | undefined;
  if (raw.credits !== undefined) {
    if (!Array.isArray(raw.credits) || raw.credits.length > TUNNEL_MAX_BATCH_FRAMES) {
      throw new TunnelProtocolError(400, "Invalid tunnel credits.");
    }
    credits = [];
    for (const entry of raw.credits) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !isValidTunnelStreamId(entry[0]) ||
        typeof entry[1] !== "number" ||
        !Number.isSafeInteger(entry[1]) ||
        entry[1] < 1 ||
        entry[1] > MAX_CREDIT_INCREMENT
      ) {
        throw new TunnelProtocolError(400, "Invalid tunnel credit entry.");
      }
      credits.push([entry[0], entry[1]]);
    }
  }
  if (!Array.isArray(raw.frames) || raw.frames.length > TUNNEL_MAX_BATCH_FRAMES) {
    throw new TunnelProtocolError(400, "Invalid tunnel frames.");
  }
  const frames: TunnelUpFrame[] = [];
  let totalDecodedBytes = 0;
  for (const item of raw.frames) {
    if (!isRecord(item) || !isValidTunnelStreamId(item.streamId)) {
      throw new TunnelProtocolError(400, "Invalid tunnel frame.");
    }
    if (item.op === "open" || item.op === "eof" || item.op === "close") {
      frames.push({ op: item.op, streamId: item.streamId });
    } else if (item.op === "data") {
      if (typeof item.b64 !== "string" || item.b64.length > TUNNEL_MAX_FRAME_BYTES * 2) {
        throw new TunnelProtocolError(400, "Invalid tunnel data frame.");
      }
      const decodedBytes = Buffer.byteLength(item.b64, "base64");
      if (decodedBytes > TUNNEL_MAX_FRAME_BYTES) {
        throw new TunnelProtocolError(400, "Tunnel data frame exceeds limit.");
      }
      totalDecodedBytes += decodedBytes;
      if (totalDecodedBytes > TUNNEL_MAX_BATCH_BYTES) {
        throw new TunnelProtocolError(413, "Tunnel push batch exceeds byte limit.");
      }
      frames.push({ op: "data", streamId: item.streamId, b64: item.b64 });
    } else {
      throw new TunnelProtocolError(400, "Unknown tunnel frame op.");
    }
  }
  return {
    tunnelSessionId: raw.tunnelSessionId,
    pushSeq: raw.pushSeq,
    ackSeq: raw.ackSeq,
    ...(credits ? { credits } : {}),
    frames,
  };
}

function parseStreamParams(raw: unknown): TunnelStreamParams {
  if (!isRecord(raw)) throw new TunnelProtocolError(400, "Invalid tunnel stream payload.");
  if (!isValidTunnelSessionId(raw.tunnelSessionId)) {
    throw new TunnelProtocolError(400, "Invalid tunnelSessionId.");
  }
  const afterSeq = raw.afterSeq ?? 0;
  if (typeof afterSeq !== "number" || !Number.isSafeInteger(afterSeq) || afterSeq < 0) {
    throw new TunnelProtocolError(400, "Invalid afterSeq.");
  }
  return { tunnelSessionId: raw.tunnelSessionId, afterSeq };
}

export class RemoteTunnelManager {
  private readonly adapter: GatewayTunnelAdapter;
  private readonly maxStreams: number;
  private readonly maxReplayBytes: number;
  private readonly idleTtlMs: number;
  private readonly initialStreamWindow: number;
  private readonly sessions = new Map<string, DeviceTunnelSession>();

  constructor(adapter: GatewayTunnelAdapter) {
    this.adapter = adapter;
    this.maxStreams = Math.max(1, Math.min(256, adapter.maxStreams ?? TUNNEL_MAX_STREAMS));
    this.maxReplayBytes = Math.max(
      256 * 1024,
      Math.min(16 * 1024 * 1024, adapter.maxReplayBytes ?? TUNNEL_MAX_REPLAY_BYTES),
    );
    this.idleTtlMs = Math.max(5_000, adapter.idleTtlMs ?? DEFAULT_IDLE_TTL_MS);
    this.initialStreamWindow = Math.max(
      TUNNEL_MAX_FRAME_BYTES,
      adapter.initialStreamWindow ?? TUNNEL_INITIAL_STREAM_WINDOW,
    );
  }

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  get activeStreamCount(): number {
    let total = 0;
    for (const session of this.sessions.values()) {
      total += session.streams.size;
    }
    return total;
  }

  closeDevice(deviceId: string): void {
    const existing = this.sessions.get(deviceId);
    if (!existing) return;
    this.destroySession(existing);
  }

  closeAll(): void {
    for (const session of this.sessions.values()) {
      this.destroySession(session);
    }
  }

  private getOrCreateSession(deviceId: string, tunnelSessionId: string): DeviceTunnelSession {
    const existing = this.sessions.get(deviceId);
    if (existing && !existing.destroyed) {
      if (existing.tunnelSessionId === tunnelSessionId) return existing;
      this.destroySession(existing);
    }
    const session: DeviceTunnelSession = {
      deviceId,
      tunnelSessionId,
      abort: new AbortController(),
      streams: new Map(),
      replay: [],
      replayBytes: 0,
      lastSeq: 0,
      evictedUpToSeq: 0,
      lastAppliedPushSeq: 0,
      readerCounter: 0,
      activeReaderId: 0,
      waiter: undefined,
      idleTimer: undefined,
      destroyed: false,
    };
    this.sessions.set(deviceId, session);
    this.armIdleTimer(session);
    return session;
  }

  private destroySession(session: DeviceTunnelSession): void {
    if (session.destroyed) return;
    session.destroyed = true;
    if (this.sessions.get(session.deviceId) === session) {
      this.sessions.delete(session.deviceId);
    }
    if (session.idleTimer !== undefined) {
      clearTimeout(session.idleTimer);
      session.idleTimer = undefined;
    }
    session.abort.abort();
    for (const streamId of session.streams.keys()) {
      this.closeHostStream(session, streamId);
    }
    session.replay.length = 0;
    session.replayBytes = 0;
    this.wakeReader(session);
  }

  private armIdleTimer(session: DeviceTunnelSession): void {
    if (session.destroyed || session.activeReaderId !== 0) return;
    if (session.idleTimer !== undefined) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      if (!session.destroyed && session.activeReaderId === 0) {
        this.destroySession(session);
      }
    }, this.idleTtlMs);
  }

  private wakeReader(session: DeviceTunnelSession): void {
    const wake = session.waiter;
    session.waiter = undefined;
    wake?.();
  }

  private enqueueDownFrame(
    session: DeviceTunnelSession,
    factory: (seq: number) => TunnelDownFrame,
    approxBytes: number,
  ): void {
    if (session.destroyed) return;
    const seq = ++session.lastSeq;
    const frame = factory(seq);
    session.replay.push({ seq, approxBytes, frame });
    session.replayBytes += approxBytes;
    while (
      session.replay.length > TUNNEL_MAX_REPLAY_FRAMES ||
      session.replayBytes > this.maxReplayBytes
    ) {
      const evicted = session.replay.shift();
      if (!evicted) break;
      session.replayBytes = Math.max(0, session.replayBytes - evicted.approxBytes);
      session.evictedUpToSeq = Math.max(session.evictedUpToSeq, evicted.seq);
    }
    this.wakeReader(session);
  }

  private applyAckAndCredits(
    session: DeviceTunnelSession,
    ackSeq: number,
    credits?: ReadonlyArray<readonly [number, number]>,
  ): void {
    if (ackSeq > 0 && session.replay.length > 0) {
      while (session.replay.length > 0 && session.replay[0]!.seq <= ackSeq) {
        const removed = session.replay.shift()!;
        session.replayBytes = Math.max(0, session.replayBytes - removed.approxBytes);
      }
    }
    if (credits) {
      for (const [streamId, bytes] of credits) {
        const stream = session.streams.get(streamId);
        if (!stream || stream.closed) continue;
        stream.credit = Math.min(this.initialStreamWindow * 2, stream.credit + bytes);
      }
    }
    if (session.replayBytes < this.maxReplayBytes * 0.85) {
      for (const stream of session.streams.values()) {
        if (!stream.closed && stream.paused && stream.credit > 0 && stream.socket) {
          stream.paused = false;
          stream.socket.resume();
        }
      }
    }
  }

  private openHostStream(session: DeviceTunnelSession, streamId: number): void {
    if (session.streams.has(streamId)) {
      throw new TunnelProtocolError(409, "Duplicate tunnel stream ID.");
    }
    if (session.streams.size >= this.maxStreams) {
      this.enqueueDownFrame(
        session,
        (seq) => ({ seq, kind: "close", streamId, reason: "stream_limit" }),
        64,
      );
      return;
    }
    const stream: HostStream = {
      streamId,
      socket: null,
      pendingWrites: [],
      writeReady: null,
      credit: this.initialStreamWindow,
      paused: false,
      eofEmitted: false,
      closed: false,
    };
    session.streams.set(streamId, stream);
    void this.adapter
      .dial(session.abort.signal)
      .then((socket) => {
        if (session.destroyed || stream.closed) {
          socket.destroy();
          return;
        }
        stream.socket = socket;
        socket.setNoDelay(true);
        const writable = () => releaseHostWrites(stream);
        socket.on("drain", writable);
        socket.on("finish", writable);
        let blocked = false;
        for (const item of stream.pendingWrites.splice(0)) {
          if (item === "eof") socket.end();
          else if (!socket.write(item)) blocked = true;
        }
        if (!blocked) writable();
        socket.on("data", (chunk: Buffer) => {
          if (session.destroyed || stream.closed) return;
          for (let offset = 0; offset < chunk.byteLength; offset += TUNNEL_MAX_FRAME_BYTES) {
            const slice = chunk.subarray(
              offset,
              Math.min(chunk.byteLength, offset + TUNNEL_MAX_FRAME_BYTES),
            );
            const b64 = bytesToBase64(slice);
            stream.credit -= slice.byteLength;
            this.enqueueDownFrame(
              session,
              (seq) => ({ seq, kind: "data", streamId, b64 }),
              b64.length + 64,
            );
          }
          if (stream.credit <= 0 || session.replayBytes >= this.maxReplayBytes * 0.85) {
            stream.paused = true;
            socket.pause();
          }
        });
        socket.on("end", () => {
          if (session.destroyed || stream.closed || stream.eofEmitted) return;
          stream.eofEmitted = true;
          this.enqueueDownFrame(session, (seq) => ({ seq, kind: "eof", streamId }), 48);
        });
        socket.on("error", () => {
          writable();
          if (session.destroyed || stream.closed) return;
          stream.closed = true;
          session.streams.delete(streamId);
          this.enqueueDownFrame(
            session,
            (seq) => ({ seq, kind: "close", streamId, reason: "socket_error" }),
            64,
          );
        });
        socket.on("close", () => {
          writable();
          if (session.destroyed || stream.closed) return;
          stream.closed = true;
          session.streams.delete(streamId);
          this.enqueueDownFrame(session, (seq) => ({ seq, kind: "close", streamId }), 48);
        });
      })
      .catch(() => {
        releaseHostWrites(stream);
        if (session.destroyed || stream.closed) return;
        stream.closed = true;
        session.streams.delete(streamId);
        this.enqueueDownFrame(
          session,
          (seq) => ({ seq, kind: "close", streamId, reason: "connect_failed" }),
          64,
        );
      });
  }

  private writeToHostStream(session: DeviceTunnelSession, streamId: number, b64: string): void {
    const stream = session.streams.get(streamId);
    if (!stream || stream.closed) return;
    const bytes = base64ToBytes(b64);
    if (bytes.byteLength === 0) return;
    let buffered = stream.socket?.writableLength ?? 0;
    for (const item of stream.pendingWrites) {
      if (item !== "eof") buffered += item.byteLength;
    }
    if (buffered + bytes.byteLength > MAX_PENDING_WRITE_BYTES) {
      this.closeHostStream(session, streamId);
      this.enqueueDownFrame(
        session,
        (seq) => ({ seq, kind: "close", streamId, reason: "buffer_overflow" }),
        64,
      );
      return;
    }
    if (stream.socket) {
      if (stream.socket.write(bytes)) return;
    } else {
      stream.pendingWrites.push(bytes);
    }
    stream.writeReady ??= Promise.withResolvers<void>();
  }

  private endHostStream(session: DeviceTunnelSession, streamId: number): void {
    const stream = session.streams.get(streamId);
    if (!stream || stream.closed) return;
    if (stream.socket) {
      stream.socket.end();
    } else {
      stream.pendingWrites.push("eof");
    }
  }

  private closeHostStream(session: DeviceTunnelSession, streamId: number): void {
    const stream = session.streams.get(streamId);
    if (!stream) return;
    stream.closed = true;
    releaseHostWrites(stream);
    stream.pendingWrites.length = 0;
    session.streams.delete(streamId);
    stream.socket?.destroy();
    stream.socket = null;
  }

  async push(deviceId: string, rawParams: unknown): Promise<TunnelPushReply> {
    const params = parsePushParams(rawParams);
    const session = this.getOrCreateSession(deviceId, params.tunnelSessionId);
    // Apply the bounded batch synchronously so retries share the wait without replaying writes.
    const reply = this.applyPush(session, params);
    // Credits and cancellations must not wait for stalled writes on any multiplexed stream.
    if (params.frames.every((frame) => frame.op === "close")) return reply;
    const writes: Promise<void>[] = [];
    for (const stream of session.streams.values()) {
      if (stream.writeReady) writes.push(stream.writeReady.promise);
    }
    if (writes.length) await Promise.all(writes);
    return reply;
  }

  private applyPush(session: DeviceTunnelSession, params: TunnelPushParams): TunnelPushReply {
    if (params.pushSeq <= session.lastAppliedPushSeq) {
      return {
        ok: true,
        duplicate: true,
        appliedPushSeq: session.lastAppliedPushSeq,
      };
    }
    if (params.pushSeq !== session.lastAppliedPushSeq + 1) {
      throw new TunnelProtocolError(409, "Out-of-order tunnel push sequence.");
    }
    this.applyAckAndCredits(session, params.ackSeq, params.credits);
    for (const frame of params.frames) {
      switch (frame.op) {
        case "open":
          this.openHostStream(session, frame.streamId);
          break;
        case "data":
          this.writeToHostStream(session, frame.streamId, frame.b64);
          break;
        case "eof":
          this.endHostStream(session, frame.streamId);
          break;
        case "close":
          this.closeHostStream(session, frame.streamId);
          break;
      }
    }
    session.lastAppliedPushSeq = params.pushSeq;
    return {
      ok: true,
      appliedPushSeq: session.lastAppliedPushSeq,
    };
  }

  async *openStream(
    deviceId: string,
    rawParams: unknown,
    signal: AbortSignal,
  ): AsyncGenerator<TunnelDownFrame, void> {
    const params = parseStreamParams(rawParams);
    const session = this.getOrCreateSession(deviceId, params.tunnelSessionId);
    if (params.afterSeq < session.evictedUpToSeq || params.afterSeq > session.lastSeq) {
      this.destroySession(session);
      yield { seq: 0, kind: "reset", reason: "replay_gap" };
      return;
    }

    const readerId = ++session.readerCounter;
    session.activeReaderId = readerId;
    if (session.idleTimer !== undefined) {
      clearTimeout(session.idleTimer);
      session.idleTimer = undefined;
    }
    // Wake any superseded stream reader so it exits immediately without closing sockets.
    this.wakeReader(session);

    const onAbort = () => this.wakeReader(session);
    signal.addEventListener("abort", onAbort, { once: true });

    let cursor = params.afterSeq;
    try {
      yield { seq: 0, kind: "ready", tunnelSessionId: session.tunnelSessionId };
      while (!signal.aborted && !session.destroyed && session.activeReaderId === readerId) {
        // ACKs and eviction both trim the contiguous replay prefix while yield is suspended.
        const index = cursor - (session.lastSeq - session.replay.length);
        if (index < 0) {
          this.destroySession(session);
          yield { seq: 0, kind: "reset", reason: "replay_gap" };
          return;
        }
        const entry = session.replay[index];
        if (entry) {
          cursor = entry.seq;
          yield entry.frame;
          continue;
        }
        await new Promise<void>((resolve) => {
          if (signal.aborted || session.destroyed || session.activeReaderId !== readerId) {
            resolve();
            return;
          }
          session.waiter = resolve;
        });
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (session.activeReaderId === readerId) {
        session.activeReaderId = 0;
        this.armIdleTimer(session);
      }
    }
  }
}

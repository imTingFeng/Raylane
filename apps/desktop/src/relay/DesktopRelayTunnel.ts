// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- Local loopback TCP server multiplexing HTTP/WS streams over an E2EE WebRTC/Relay tunnel.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import type { RelayClientConnector } from "@raylane/surface-bridge/client";
import { RelayHttpError } from "@raylane/surface-bridge/client";
import {
  TUNNEL_MAX_BATCH_BYTES,
  TUNNEL_MAX_BATCH_FRAMES,
  TUNNEL_MAX_FRAME_BYTES,
  base64ToBytes,
  bytesToBase64,
  type TunnelPushParams,
  type TunnelUpFrame,
} from "@raylane/surface-bridge/tunnel";

export interface DesktopRelayTunnelEndpoint {
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly port: number;
}

interface LocalClientStream {
  readonly streamId: number;
  readonly socket: NodeNet.Socket;
  hostClosed: boolean;
  localClosed: boolean;
}

interface PendingUpFrame {
  readonly frame: TunnelUpFrame;
  readonly approxBytes: number;
}

const MAX_QUEUED_UP_BYTES = 256 * 1024;
const CREDIT_FLUSH_THRESHOLD_BYTES = 64 * 1024;
const CREDIT_FLUSH_DELAY_MS = 25;
const MAX_PUSH_RETRIES = 6;

function makeTunnelSessionId(): string {
  return `tun_${NodeCrypto.randomBytes(16).toString("hex")}`;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Exposes a strictly loopback-only (`127.0.0.1:<ephemeral>`) TCP endpoint for a single
 * paired full-control `RelayClientConnector`, multiplexing arbitrary HTTP/1.1 and WebSocket
 * traffic over the connector's active WebRTC P2P path with automatic Relay E2EE failover.
 */
export class DesktopRelayTunnel {
  private readonly connector: RelayClientConnector;
  private readonly onClosed: ((reason?: string) => void) | undefined;
  private readonly lifecycle = new AbortController();
  private server: NodeNet.Server | undefined;
  private endpoint: DesktopRelayTunnelEndpoint | undefined;
  private streamAbort: AbortController | undefined;
  private transportHandoverRequested = false;

  private tunnelSessionId = makeTunnelSessionId();
  private nextStreamId = 0;
  private nextPushSeq = 0;
  private lastAppliedSeq = 0;
  private lastSentAckSeq = 0;
  private readonly streams = new Map<number, LocalClientStream>();
  private readonly pendingFrames: PendingUpFrame[] = [];
  private readonly pendingCloses: TunnelUpFrame[] = [];
  private queuedUpBytes = 0;
  private readonly pendingCredits = new Map<number, number>();
  private pendingCreditBytes = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private flushing = false;
  private inFlightFrameSession: string | undefined;
  private socketsPaused = false;
  private stopped = false;

  constructor(
    connector: RelayClientConnector,
    options?: { readonly onClosed?: (reason?: string) => void },
  ) {
    this.connector = connector;
    this.onClosed = options?.onClosed;
  }

  getEndpoint(): DesktopRelayTunnelEndpoint | null {
    return this.stopped ? null : (this.endpoint ?? null);
  }

  async start(): Promise<DesktopRelayTunnelEndpoint> {
    if (this.stopped) throw new Error("Relay tunnel is closed.");
    if (this.endpoint) return this.endpoint;

    const server = NodeNet.createServer((socket) => this.handleIncomingSocket(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      server.close();
      throw new Error("Failed to bind local P2P tunnel loopback port.");
    }
    this.endpoint = {
      port: addr.port,
      httpBaseUrl: `http://127.0.0.1:${addr.port}`,
      wsBaseUrl: `ws://127.0.0.1:${addr.port}`,
    };
    void this.runDownstreamLoop();
    return this.endpoint;
  }

  /** Re-anchor the downstream tunnel stream onto the newly active transport (e.g., Relay -> WebRTC). */
  notifyTransportChanged(): void {
    if (this.stopped) return;
    if (this.streamAbort) {
      this.transportHandoverRequested = true;
      this.streamAbort.abort();
    }
  }

  stop(reason?: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.lifecycle.abort();
    this.streamAbort?.abort();
    this.streamAbort = undefined;
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    this.destroyAllLocalSockets();
    this.pendingFrames.length = 0;
    this.queuedUpBytes = 0;
    this.pendingCredits.clear();
    this.pendingCreditBytes = 0;
    const server = this.server;
    this.server = undefined;
    this.endpoint = undefined;
    server?.close();
    this.onClosed?.(reason);
  }

  private destroyAllLocalSockets(): void {
    for (const stream of this.streams.values()) {
      stream.localClosed = true;
      stream.hostClosed = true;
      stream.socket.destroy();
    }
    this.streams.clear();
    this.pendingCloses.length = 0;
    this.socketsPaused = false;
  }

  private resetTunnelSession(): void {
    this.destroyAllLocalSockets();
    this.pendingFrames.length = 0;
    this.queuedUpBytes = 0;
    this.pendingCredits.clear();
    this.pendingCreditBytes = 0;
    this.tunnelSessionId = makeTunnelSessionId();
    this.nextPushSeq = 0;
    this.lastAppliedSeq = 0;
    this.lastSentAckSeq = 0;
    this.inFlightFrameSession = undefined;
    if (this.streamAbort) {
      this.transportHandoverRequested = true;
      this.streamAbort.abort();
    }
  }

  private handleIncomingSocket(socket: NodeNet.Socket): void {
    if (this.stopped) {
      socket.destroy();
      return;
    }
    socket.setNoDelay(true);
    const streamId = ++this.nextStreamId;
    const stream: LocalClientStream = {
      streamId,
      socket,
      hostClosed: false,
      localClosed: false,
    };
    this.streams.set(streamId, stream);
    this.enqueueUpFrame({ op: "open", streamId }, 32);

    if (this.socketsPaused) {
      socket.pause();
    }

    socket.on("data", (chunk: Buffer) => {
      if (this.stopped || stream.localClosed || stream.hostClosed) return;
      for (let offset = 0; offset < chunk.byteLength; offset += TUNNEL_MAX_FRAME_BYTES) {
        const slice = chunk.subarray(
          offset,
          Math.min(chunk.byteLength, offset + TUNNEL_MAX_FRAME_BYTES),
        );
        const b64 = bytesToBase64(slice);
        this.enqueueUpFrame({ op: "data", streamId, b64 }, slice.byteLength);
      }
      if (this.queuedUpBytes >= MAX_QUEUED_UP_BYTES && !this.socketsPaused) {
        this.socketsPaused = true;
        for (const active of this.streams.values()) {
          active.socket.pause();
        }
      }
    });

    socket.on("end", () => {
      if (this.stopped || stream.localClosed || stream.hostClosed) return;
      this.enqueueUpFrame({ op: "eof", streamId }, 24);
    });

    socket.on("error", () => {
      this.closeLocalStream(stream);
    });

    socket.on("close", () => {
      this.closeLocalStream(stream);
    });
  }

  private closeLocalStream(stream: LocalClientStream): void {
    if (stream.localClosed) return;
    stream.localClosed = true;
    this.streams.delete(stream.streamId);
    this.pendingCredits.delete(stream.streamId);
    // A cancelled upload must not wait for its own drain or replay queued data after close.
    let unopened = false;
    for (let index = this.pendingFrames.length - 1; index >= 0; index--) {
      const pending = this.pendingFrames[index]!;
      if (pending.frame.streamId !== stream.streamId) continue;
      if (pending.frame.op === "open") unopened = true;
      this.queuedUpBytes -= pending.approxBytes;
      this.pendingFrames.splice(index, 1);
    }
    if (!this.stopped && !stream.hostClosed && !unopened) {
      this.pendingCloses.push({ op: "close", streamId: stream.streamId });
    }
    this.resumeLocalReads();
    this.scheduleFlush(true);
  }

  private resumeLocalReads(): void {
    if (!this.socketsPaused || this.queuedUpBytes >= MAX_QUEUED_UP_BYTES / 2) return;
    this.socketsPaused = false;
    for (const active of this.streams.values()) active.socket.resume();
  }

  private enqueueUpFrame(frame: TunnelUpFrame, approxBytes: number): void {
    if (this.stopped) return;
    this.pendingFrames.push({ frame, approxBytes });
    this.queuedUpBytes += approxBytes;
    this.scheduleFlush(true);
  }

  private recordCredit(streamId: number, bytes: number): void {
    if (this.stopped || bytes <= 0 || !this.streams.has(streamId)) return;
    this.pendingCredits.set(streamId, (this.pendingCredits.get(streamId) ?? 0) + bytes);
    this.pendingCreditBytes += bytes;
    const immediate =
      this.pendingCreditBytes >= CREDIT_FLUSH_THRESHOLD_BYTES ||
      this.lastAppliedSeq - this.lastSentAckSeq >= 16;
    this.scheduleFlush(immediate);
  }

  private scheduleFlush(immediate: boolean): void {
    if (this.stopped) return;
    if (immediate) {
      if (this.flushTimer !== undefined) {
        clearTimeout(this.flushTimer);
        this.flushTimer = undefined;
      }
      if (!this.flushing) {
        void this.runFlushLoop();
      }
      return;
    }
    if (this.flushing || this.flushTimer !== undefined) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      if (!this.stopped && !this.flushing) {
        void this.runFlushLoop();
      }
    }, CREDIT_FLUSH_DELAY_MS);
  }

  private async runFlushLoop(): Promise<void> {
    if (this.flushing || this.stopped) return;
    this.flushing = true;
    try {
      while (!this.stopped) {
        const hasAckOrCredits =
          this.pendingCreditBytes > 0 || this.lastAppliedSeq > this.lastSentAckSeq;
        const sendingCloses = this.pendingCloses.length > 0;
        const hasData = !this.inFlightFrameSession && this.pendingFrames.length > 0;
        if (!hasAckOrCredits && !sendingCloses && !hasData) break;

        if (this.connector.getSnapshot().phase !== "connected") {
          await sleep(150, this.lifecycle.signal);
          continue;
        }

        const batchFrames = this.pendingCloses.splice(0, TUNNEL_MAX_BATCH_FRAMES);
        const frameLimit = hasData && !sendingCloses ? TUNNEL_MAX_BATCH_FRAMES : 0;
        let batchBytes = 0;
        while (this.pendingFrames.length > 0 && batchFrames.length < frameLimit) {
          const next = this.pendingFrames[0]!;
          if (batchFrames.length > 0 && batchBytes + next.approxBytes > TUNNEL_MAX_BATCH_BYTES) {
            break;
          }
          this.pendingFrames.shift();
          this.queuedUpBytes = Math.max(0, this.queuedUpBytes - next.approxBytes);
          batchFrames.push(next.frame);
          batchBytes += next.approxBytes;
        }

        this.resumeLocalReads();

        const credits: Array<readonly [number, number]> = [];
        for (const [streamId, bytes] of this.pendingCredits) {
          if (bytes > 0) credits.push([streamId, bytes]);
        }
        this.pendingCredits.clear();
        this.pendingCreditBytes = 0;

        const sessionId = this.tunnelSessionId;
        const pushSeq = ++this.nextPushSeq;
        const ackSeq = this.lastAppliedSeq;
        const payload = {
          tunnelSessionId: sessionId,
          pushSeq,
          ackSeq,
          ...(credits.length > 0 ? { credits } : {}),
          frames: batchFrames,
        };

        this.lastSentAckSeq = ackSeq;
        if (sendingCloses || batchFrames.length === 0) {
          await this.pushWithRetry(payload);
        } else {
          // Keep one data batch in flight. Control pushes can return credit while it drains.
          this.inFlightFrameSession = sessionId;
          void this.pushWithRetry(payload).finally(() => {
            if (this.inFlightFrameSession !== sessionId) return;
            this.inFlightFrameSession = undefined;
            this.scheduleFlush(true);
          });
        }
      }
    } finally {
      this.flushing = false;
    }
  }

  private async pushWithRetry(payload: TunnelPushParams): Promise<void> {
    const { tunnelSessionId } = payload;
    for (let attempt = 0; attempt <= MAX_PUSH_RETRIES; attempt++) {
      if (this.stopped || this.tunnelSessionId !== tunnelSessionId) return;
      try {
        await this.connector.pushTunnel(payload, this.lifecycle.signal);
        return;
      } catch (error) {
        if (this.stopped || this.tunnelSessionId !== tunnelSessionId) return;
        if (error instanceof RelayHttpError) {
          if (error.status === 403) {
            this.stop("Remote tunnel requires Full control access on the host.");
            return;
          }
          // A control push may overtake its preceding data batch on a different transport.
          if (error.status === 409 && payload.frames.some((frame) => frame.op !== "close")) break;
        }
        if (attempt < MAX_PUSH_RETRIES) {
          await sleep(Math.min(1_500, 150 * 2 ** attempt), this.lifecycle.signal);
        }
      }
    }
    this.resetTunnelSession();
  }

  private async runDownstreamLoop(): Promise<void> {
    let backoffMs = 150;
    while (!this.stopped && !this.lifecycle.signal.aborted) {
      const snap = this.connector.getSnapshot();
      if (snap.phase === "revoked" || snap.phase === "disconnected") {
        this.stop("Remote relay connection closed.");
        return;
      }
      if (snap.phase !== "connected") {
        await sleep(200, this.lifecycle.signal);
        continue;
      }

      const streamController = new AbortController();
      this.streamAbort = streamController;
      this.transportHandoverRequested = false;
      const signal = AbortSignal.any([this.lifecycle.signal, streamController.signal]);
      const sessionId = this.tunnelSessionId;
      const afterSeq = this.lastAppliedSeq;

      try {
        for await (const frame of this.connector.openTunnelStream(
          { tunnelSessionId: sessionId, afterSeq },
          signal,
        )) {
          if (this.stopped || this.lifecycle.signal.aborted) return;
          if (frame.kind === "ready") {
            backoffMs = 150;
            continue;
          }
          if (frame.kind === "reset") {
            this.resetTunnelSession();
            break;
          }
          if (frame.seq <= this.lastAppliedSeq) continue;
          this.lastAppliedSeq = frame.seq;

          const stream = this.streams.get(frame.streamId);
          if (frame.kind === "data") {
            const bytes = base64ToBytes(frame.b64);
            if (!stream || stream.localClosed || stream.hostClosed) {
              this.scheduleFlush(false);
              continue;
            }
            const { streamId } = frame;
            const { byteLength } = bytes;
            stream.socket.write(bytes, (error) => {
              if (!error && !stream.hostClosed) this.recordCredit(streamId, byteLength);
            });
          } else if (frame.kind === "eof") {
            if (stream && !stream.localClosed) {
              stream.socket.end();
            }
            this.scheduleFlush(false);
          } else if (frame.kind === "close") {
            if (stream) {
              stream.hostClosed = true;
              this.pendingCredits.delete(frame.streamId);
              // Keep draining sockets tracked until local close so a reset can still abort them.
              if (frame.reason !== undefined) stream.socket.destroy();
              else stream.socket.destroySoon();
            }
            this.scheduleFlush(false);
          }
        }
      } catch (error) {
        if (this.stopped || this.lifecycle.signal.aborted) return;
        if (error instanceof RelayHttpError && error.status === 403) {
          this.stop("Remote tunnel requires Full control access on the host.");
          return;
        }
      } finally {
        if (this.streamAbort === streamController) {
          this.streamAbort = undefined;
        }
      }

      if (this.stopped || this.lifecycle.signal.aborted) return;
      if (this.transportHandoverRequested) {
        // Immediate zero-delay handover onto newly upgraded WebRTC (or fallback Relay).
        this.transportHandoverRequested = false;
        continue;
      }
      await sleep(backoffMs, this.lifecycle.signal);
      backoffMs = Math.min(2_000, backoffMs * 2);
    }
  }
}

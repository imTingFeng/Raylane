// @effect-diagnostics globalTimers:off -- Direct transports are also used by the standalone browser client.
import { encodeRemoteReply } from "./transport.ts";

export interface DirectGateway {
  exchange(wire: unknown): Promise<unknown>;
  events(wire: unknown, signal: AbortSignal): Promise<AsyncIterable<unknown>>;
}

export interface RtcPeer {
  readonly closed: AbortSignal;
  readonly open: Promise<void>;
  offer(): Promise<string>;
  answer(sdp: string): Promise<string>;
  accept(sdp: string): Promise<void>;
  request(route: "exchange" | "events", wire: unknown, signal: AbortSignal): Promise<Response>;
  close(): void;
}

export interface RtcPeerOptions {
  readonly allowPrivatePeers?: boolean;
}

export type RtcFactory = (host?: DirectGateway, options?: RtcPeerOptions) => Promise<RtcPeer>;

export interface RtcChannel {
  readonly bufferedAmount: number;
  send(data: string): void;
  onMessage(handle: (data: unknown) => void): void;
  onDrain(handle: () => void): void;
  bufferedAmountLowThreshold: number;
}

const CHUNK = 12 * 1024;
const MAX_MESSAGE = 8 * 1024 * 1024;
const MAX_PENDING = 12;
const MAX_BUFFERED = 512 * 1024;
const encoder = new TextEncoder();

interface Pending {
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
  cleanup: () => void;
}

// The reliable, ordered channel carries only encrypted envelopes. Fragments of different
// messages cannot interleave, so even a malicious peer gets just one partial message.
export class RtcExchange {
  private readonly channel: RtcChannel;
  private readonly host: DirectGateway | undefined;
  private readonly fail: () => void;
  private readonly pending = new Map<number, Pending>();
  private readonly serving = new Map<number, AbortController>();
  private nextId = 0;
  private tail = Promise.resolve();
  private buffered = 0;
  private partial = "";
  private stopped = false;
  private resume: (() => void) | undefined;

  constructor(channel: RtcChannel, host: DirectGateway | undefined, close: () => void) {
    this.channel = channel;
    this.host = host;
    this.fail = close;
    channel.bufferedAmountLowThreshold = MAX_BUFFERED / 2;
    channel.onDrain(() => this.resume?.());
    channel.onMessage((data) => {
      if (this.stopped) return;
      try {
        if (
          typeof data !== "string" ||
          data.length > CHUNK + 1 ||
          (data[0] !== "+" && data[0] !== ".") ||
          (data[0] === "+" && data.length !== CHUNK + 1)
        )
          throw new Error("Invalid fragment");
        this.partial += data.slice(1);
        if (this.partial.length > MAX_MESSAGE) throw new Error("Oversized message");
        if (data[0] === "+") return;
        const frame: unknown = JSON.parse(this.partial);
        this.partial = "";
        if (
          !Array.isArray(frame) ||
          frame.length !== 3 ||
          !Number.isSafeInteger(frame[0]) ||
          frame[0] < 1 ||
          typeof frame[1] !== "string"
        )
          throw new Error("Invalid frame");
        this.receive(frame[0], frame[1], frame[2]);
      } catch {
        close();
      }
    });
  }

  close(): void {
    this.stopped = true;
    this.partial = "";
    this.resume?.();
    for (const controller of this.serving.values()) controller.abort();
    this.serving.clear();
    for (const entry of this.pending.values()) {
      const error = new Error("WebRTC connection closed.");
      entry.cleanup();
      entry.reject(error);
      entry.stream?.error(error);
    }
    this.pending.clear();
  }

  private send(
    id: number,
    kind: string,
    body: unknown = null,
    signal?: AbortSignal,
  ): Promise<void> {
    const text = JSON.stringify([id, kind, body]);
    if (
      this.stopped ||
      text.length > MAX_MESSAGE ||
      this.buffered + text.length > 2 * MAX_MESSAGE
    ) {
      this.fail();
      return Promise.reject(new Error("WebRTC queue unavailable."));
    }
    this.buffered += text.length;
    const next = this.tail
      .then(async () => {
        for (let i = 0; i < text.length; i += CHUNK) {
          if (!this.stopped && this.channel.bufferedAmount > MAX_BUFFERED) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(this.fail, 10_000);
              this.resume = () => {
                this.resume = undefined;
                clearTimeout(timer);
                resolve();
              };
            });
          }
          if (this.stopped) throw new Error("WebRTC connection closed.");
          if (signal?.aborted) {
            // A partial frame would corrupt the next message on this ordered channel.
            if (i > 0) this.fail();
            return;
          }
          this.channel.send((i + CHUNK < text.length ? "+" : ".") + text.slice(i, i + CHUNK));
        }
      })
      .finally(() => {
        this.buffered -= text.length;
      });
    this.tail = next.catch(this.fail);
    return next;
  }

  request(route: "exchange" | "events", wire: unknown, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    if (this.host || this.stopped || this.pending.size >= MAX_PENDING) {
      throw new Error("WebRTC connection unavailable.");
    }
    const id = ++this.nextId;
    return new Promise<Response>((resolve, reject) => {
      const abort = () => {
        const entry = this.pending.get(id);
        if (!entry) return;
        entry.cleanup();
        reject(signal.reason);
        entry.stream?.error(signal.reason);
        void this.send(id, "cancel").catch(this.fail);
      };
      const cleanup = () => {
        this.pending.delete(id);
        signal.removeEventListener("abort", abort);
      };
      this.pending.set(id, { resolve, reject, cleanup });
      signal.addEventListener("abort", abort, { once: true });
      void this.send(id, route, wire, signal).catch(this.fail);
    });
  }

  private receive(id: number, kind: string, data: unknown): void {
    if (this.host) {
      if (kind === "cancel") {
        this.serving.get(id)?.abort();
        return;
      }
      if (
        (kind !== "exchange" && kind !== "events") ||
        this.serving.has(id) ||
        this.serving.size >= MAX_PENDING
      ) {
        this.fail();
        return;
      }
      const controller = new AbortController();
      this.serving.set(id, controller);
      void this.serve(this.host, id, kind, data, controller.signal)
        .catch(this.fail)
        .finally(() => this.serving.delete(id));
      return;
    }
    const entry = this.pending.get(id);
    if (!entry) return;
    if (kind === "start" && !entry.stream) {
      const stream = new ReadableStream<Uint8Array>(
        {
          start: (sink) => {
            entry.stream = sink;
          },
          cancel: () => {
            entry.cleanup();
            return this.send(id, "cancel");
          },
        },
        { highWaterMark: 128 },
      );
      entry.resolve(new Response(stream, { headers: { "Content-Type": "text/event-stream" } }));
    } else if (kind === "event" && entry.stream) {
      if ((entry.stream.desiredSize ?? 0) <= 0) throw new Error("Slow event consumer.");
      entry.stream.enqueue(encoder.encode("data: " + JSON.stringify(data) + "\n\n"));
    } else if (kind === "end" && entry.stream) {
      entry.stream.close();
      entry.cleanup();
    } else if (kind === "reply" && !entry.stream) {
      entry.resolve(new Response(encodeRemoteReply(data)));
      entry.cleanup();
    } else if (kind === "error" && typeof data === "number" && data >= 400 && data <= 599) {
      entry.stream?.error(new Error("Direct stream interrupted."));
      entry.resolve(new Response(null, { status: data }));
      entry.cleanup();
    } else throw new Error("Unknown WebRTC message.");
  }

  private async serve(
    host: DirectGateway,
    id: number,
    kind: string,
    wire: unknown,
    signal: AbortSignal,
  ) {
    try {
      if (kind === "exchange") {
        const reply = await host.exchange(wire);
        if (!signal.aborted) await this.send(id, "reply", reply);
      } else {
        const stream = await host.events(wire, signal);
        if (signal.aborted) return;
        await this.send(id, "start");
        for await (const event of stream) {
          if (signal.aborted) return;
          await this.send(id, "event", event, signal);
        }
        if (!signal.aborted) await this.send(id, "end");
      }
    } catch (error) {
      if (signal.aborted) return;
      const status =
        error instanceof Error && "status" in error && typeof error.status === "number"
          ? error.status
          : 503;
      await this.send(id, "error", status);
    }
  }
}

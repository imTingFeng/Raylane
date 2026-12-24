import type { RtcPeer } from "@raylane/surface-bridge/rtc";
import {
  createBrowserRtcPeer,
  type BrowserRtcPeerOptions,
} from "@raylane/surface-bridge/rtc-browser";
import type { Action, Notice } from "./model";

export type RtcWorkerNotice = Extract<
  Notice,
  { type: "rtc.connect" | "rtc.answer" | "rtc.close" | "rtc.request" | "rtc.cancel" }
>;

export function isRtcWorkerNotice(notice: Notice): notice is RtcWorkerNotice {
  return (
    notice.type === "rtc.connect" ||
    notice.type === "rtc.answer" ||
    notice.type === "rtc.close" ||
    notice.type === "rtc.request" ||
    notice.type === "rtc.cancel"
  );
}

/**
 * Hosts browser RTCPeerConnection on the window main thread (Web Workers cannot instantiate
 * RTCPeerConnection) while keeping all E2EE/PoP keys strictly inside `remote.worker.ts`.
 * Only already-sealed envelopes and SDP strings cross this bridge.
 */
export class MainThreadRtcBridge {
  private readonly post: (action: Action, transfer?: Transferable[]) => void;
  private readonly createPeer: (options?: BrowserRtcPeerOptions) => Promise<RtcPeer>;
  private readonly onStreamOpen: ((id: number) => void) | undefined;
  private peer: RtcPeer | null = null;
  private activeGen = 0;
  private readonly requests = new Map<number, AbortController>();

  constructor(
    post: (action: Action, transfer?: Transferable[]) => void,
    createPeer: (options?: BrowserRtcPeerOptions) => Promise<RtcPeer> = createBrowserRtcPeer,
    onStreamOpen?: (id: number) => void,
  ) {
    this.post = post;
    this.createPeer = createPeer;
    this.onStreamOpen = onStreamOpen;
  }

  closeAll(): void {
    this.activeGen++;
    this.teardownActivePeer();
  }

  private teardownActivePeer(): void {
    for (const controller of this.requests.values()) {
      controller.abort();
    }
    this.requests.clear();
    const current = this.peer;
    this.peer = null;
    current?.close();
  }

  handle(notice: RtcWorkerNotice): void {
    switch (notice.type) {
      case "rtc.connect":
        void this.startOffer(notice.gen, notice.allowPrivatePeers);
        return;
      case "rtc.answer":
        void this.acceptAnswer(notice.gen, notice.sdp);
        return;
      case "rtc.close":
        if (notice.gen >= this.activeGen) {
          this.activeGen = notice.gen;
          this.teardownActivePeer();
        }
        return;
      case "rtc.request":
        void this.runRequest(notice.id, notice.gen, notice.route, notice.wire);
        return;
      case "rtc.cancel": {
        const controller = this.requests.get(notice.id);
        if (controller) {
          this.requests.delete(notice.id);
          controller.abort();
        }
        return;
      }
    }
  }

  private async startOffer(gen: number, allowPrivatePeers: boolean): Promise<void> {
    this.teardownActivePeer();
    this.activeGen = gen;
    let created: RtcPeer | undefined;
    try {
      created = await this.createPeer({ allowPrivatePeers });
      if (this.activeGen !== gen) {
        created.close();
        return;
      }
      this.peer = created;
      created.closed.addEventListener(
        "abort",
        () => {
          if (this.peer === created) {
            this.peer = null;
            for (const controller of this.requests.values()) controller.abort();
            this.requests.clear();
          }
          if (this.activeGen === gen) {
            this.post({ type: "rtc.state", gen, state: "closed" });
          }
        },
        { once: true },
      );
      const sdp = await created.offer();
      if (this.activeGen !== gen || created.closed.aborted) {
        created.close();
        return;
      }
      this.post({ type: "rtc.offer", gen, sdp });
    } catch (error) {
      created?.close();
      if (this.peer === created) this.peer = null;
      if (this.activeGen === gen) {
        this.post({
          type: "rtc.offer",
          gen,
          error: error instanceof Error ? error.message : "WebRTC offer failed.",
        });
      }
    }
  }

  private async acceptAnswer(gen: number, sdp: string): Promise<void> {
    const active = this.peer;
    if (!active || this.activeGen !== gen || active.closed.aborted) {
      this.post({ type: "rtc.state", gen, state: "closed" });
      return;
    }
    try {
      await active.accept(sdp);
      if (this.activeGen !== gen || this.peer !== active || active.closed.aborted) {
        return;
      }
      this.post({ type: "rtc.state", gen, state: "open" });
    } catch {
      if (this.peer === active) {
        this.teardownActivePeer();
      } else {
        active.close();
      }
      if (this.activeGen === gen) {
        this.post({ type: "rtc.state", gen, state: "closed" });
      }
    }
  }

  private async runRequest(
    id: number,
    gen: number,
    route: "exchange" | "events",
    wire: unknown,
  ): Promise<void> {
    const active = this.peer;
    if (!active || this.activeGen !== gen || active.closed.aborted) {
      if (route === "exchange") {
        this.post({ type: "rtc.response", id, ok: false, status: 0, error: "WebRTC closed." });
      } else {
        this.post({ type: "rtc.end", id, error: "WebRTC closed." });
      }
      return;
    }
    const controller = new AbortController();
    this.requests.set(id, controller);
    try {
      const response = await active.request(route, wire, controller.signal);
      if (route === "exchange") {
        if (!response.ok) {
          this.post({ type: "rtc.response", id, ok: false, status: response.status });
          return;
        }
        const body = await response.arrayBuffer();
        this.post({ type: "rtc.response", id, ok: true, status: response.status, body }, [body]);
        return;
      }
      if (!response.ok || !response.body) {
        this.post({
          type: "rtc.end",
          id,
          status: response.status,
          error: `Host returned ${response.status}`,
        });
        return;
      }
      this.onStreamOpen?.(id);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        while (!controller.signal.aborted) {
          const part = await reader.read();
          if (part.done) break;
          if (part.value) {
            this.post({ type: "rtc.chunk", id, text: part.value });
          }
        }
        this.post({ type: "rtc.end", id });
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "WebRTC request failed.";
      if (route === "exchange") {
        this.post({ type: "rtc.response", id, ok: false, status: 0, error: message });
      } else {
        this.post({ type: "rtc.end", id, error: message });
      }
    } finally {
      this.requests.delete(id);
    }
  }
}

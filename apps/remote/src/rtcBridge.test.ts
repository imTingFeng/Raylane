import type { RtcPeer } from "@raylane/surface-bridge/rtc";
import { describe, expect, it } from "vite-plus/test";
import type { Action } from "./model";
import { MainThreadRtcBridge } from "./rtcBridge";

describe("MainThreadRtcBridge", () => {
  it("completes offer/answer handshake, forwards sealed exchange & SSE chunks, and notifies closed state on drop", async () => {
    const actions: Action[] = [];
    const encoder = new TextEncoder();
    const closed = new AbortController();
    let resolveOpen!: () => void;
    const open = new Promise<void>((resolve) => {
      resolveOpen = resolve;
    });

    const fakePeer: RtcPeer = {
      closed: closed.signal,
      open,
      offer: async () => "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n",
      answer: async () => "",
      accept: async () => {
        resolveOpen();
      },
      request: async (route) => {
        if (route === "exchange") {
          return new Response(new Uint8Array([1, 2, 3, 4]));
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"seq":7}\n\n'));
            controller.close();
          },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
      },
      close: () => {
        if (!closed.signal.aborted) closed.abort();
      },
    };

    const bridge = new MainThreadRtcBridge(
      (action) => actions.push(action),
      async () => fakePeer,
    );

    bridge.handle({ type: "rtc.connect", gen: 1, allowPrivatePeers: true });
    await expect
      .poll(() => actions.some((a) => a.type === "rtc.offer" && a.gen === 1 && Boolean(a.sdp)))
      .toBe(true);

    bridge.handle({ type: "rtc.answer", gen: 1, sdp: "v=0\r\n" });
    await expect
      .poll(() => actions.some((a) => a.type === "rtc.state" && a.gen === 1 && a.state === "open"))
      .toBe(true);

    bridge.handle({
      type: "rtc.request",
      id: 10,
      gen: 1,
      route: "exchange",
      wire: { kind: "req" },
    });
    await expect
      .poll(() =>
        actions.some(
          (a) =>
            a.type === "rtc.response" &&
            a.id === 10 &&
            a.ok &&
            a.body instanceof ArrayBuffer &&
            a.body.byteLength === 4,
        ),
      )
      .toBe(true);

    bridge.handle({ type: "rtc.request", id: 11, gen: 1, route: "events", wire: { kind: "req" } });
    await expect
      .poll(() =>
        actions.some((a) => a.type === "rtc.chunk" && a.id === 11 && a.text.includes('"seq":7')),
      )
      .toBe(true);
    await expect
      .poll(() => actions.some((a) => a.type === "rtc.end" && a.id === 11 && !a.error))
      .toBe(true);

    // Peer drop reports closed state back to worker so Relay fallback triggers immediately.
    fakePeer.close();
    await expect
      .poll(() =>
        actions.some((a) => a.type === "rtc.state" && a.gen === 1 && a.state === "closed"),
      )
      .toBe(true);
  });

  it("reports offer failure cleanly when browser WebRTC negotiation fails", async () => {
    const actions: Action[] = [];
    const bridge = new MainThreadRtcBridge(
      (action) => actions.push(action),
      async () => {
        throw new Error("No usable WebRTC ICE candidates gathered.");
      },
    );
    bridge.handle({ type: "rtc.connect", gen: 2, allowPrivatePeers: true });
    await expect
      .poll(() =>
        actions.some(
          (a) =>
            a.type === "rtc.offer" &&
            a.gen === 2 &&
            !a.sdp &&
            a.error === "No usable WebRTC ICE candidates gathered.",
        ),
      )
      .toBe(true);
  });
});

import { encodeRemoteReply } from "@raylane/surface-bridge/transport";
import { describe, expect, it } from "vite-plus/test";
import { installIosRtc } from "./iosRtc";

describe("native WebKit transport", () => {
  it("delivers sealed JSON replies and SSE, honors public-only offers and cancels the watch", async () => {
    const actions: unknown[] = [];
    const closed = new AbortController();
    const reply = { iv: "AAAAAAAAAAAAAAAA", body: "AAAAAAAAAAAAAAAAAAAAAA" };
    const wire = { kind: "req", body: "sealed" };
    const received: unknown[] = [];
    let cancelled = false;
    const handle = installIosRtc(
      (action) => actions.push(JSON.parse(JSON.stringify(action))),
      async (options) => {
        expect(options?.allowPrivatePeers).toBe(false);
        return {
          closed: closed.signal,
          open: Promise.resolve(),
          offer: async () => "offer",
          accept: async (answer) => {
            expect(answer).toBe("answer");
          },
          answer: async () => "",
          request: async (route, request, signal) => {
            received.push(request);
            if (route === "exchange") return new Response(encodeRemoteReply(reply));
            return new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode("data: sealed\n\n"));
                  signal.addEventListener("abort", () => {
                    cancelled = true;
                    controller.close();
                  });
                },
              }),
            );
          },
          close: () => closed.abort(),
        };
      },
    );
    handle({ type: "rtc.connect", gen: 1, allowPrivatePeers: false });
    await expect.poll(() => actions).toContainEqual({ type: "rtc.offer", gen: 1, sdp: "offer" });
    handle({ type: "rtc.answer", gen: 1, sdp: "answer" });
    await expect.poll(() => actions).toContainEqual({ type: "rtc.state", gen: 1, state: "open" });
    handle({ type: "rtc.request", gen: 1, id: 1, route: "exchange", wire });
    handle({ type: "rtc.request", gen: 1, id: 2, route: "events", wire });
    await expect
      .poll(() => actions)
      .toContainEqual({ type: "rtc.response", id: 1, ok: true, status: 200, body: reply });
    await expect
      .poll(() => actions)
      .toContainEqual({ type: "rtc.chunk", id: 2, text: "data: sealed\n\n" });
    expect(received).toEqual([wire, wire]);
    expect(actions).toContainEqual({ type: "rtc.started", id: 2 });
    handle({ type: "rtc.cancel", id: 2 });
    expect(cancelled).toBe(true);
    handle({ type: "rtc.close", gen: 1 });
    expect(closed.signal.aborted).toBe(true);
  });
});

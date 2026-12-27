import { expect, it, vi } from "vite-plus/test";
import type { Action, Notice } from "./model";

// Keep the worker queue, stream lifecycle and outbox real. Replace the browser vault and wire codec.
vi.mock("./vault", () => ({
  restoreConnection: async () => ({ tier: 1, hostId: "host", session: {} }),
  toHostSummary: (connection: unknown) => connection,
  listSavedHosts: async () => ({ items: [] }),
  listCachedModuleIds: async () => [],
  cached: async (name: string) =>
    name === "outbox"
      ? [{ op: "message.send", args: { commandId: "pending", threadId: "t1" } }]
      : name === "thread:t1"
        ? { seq: 7, running: true, messages: [], cards: [] }
        : undefined,
  cacheValue: async () => undefined,
}));

vi.mock("@raylane/surface-bridge/remote", () => ({
  sealRequest: async (_session: unknown, op: string, args: unknown) => ({ op, args }),
  openReply: async (_session: unknown, { op }: { op: string }) => {
    if (op === "host.info") return { webRtcEnabled: true };
    if (op === "rtc.offer") return { sdp: "answer" };
    if (op === "sync.thread") return { seq: 7, unchanged: true };
    if (op === "sync.shell") return { seq: 7, projects: [], threads: [] };
    return { seq: 7 };
  },
}));

vi.mock("@raylane/surface-bridge/transport", () => ({
  encodeRemoteRequest: JSON.stringify,
  decodeRemoteReply: () => ({}),
}));

it.each(["peer loss", "stream failure", "WebRTC disable"])(
  "resumes cached work and immediately switches the live stream to Relay on %s",
  async (reason) => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const relayStreams: unknown[] = [];
    const exchanges: unknown[] = [];
    const notices: Notice[] = [];
    const send = (data: Action) => scope.onmessage({ data });
    const scope = {
      onmessage: (_event: { data: Action }) => {},
      postMessage(notice: Notice) {
        notices.push(notice);
        if (notice.type === "rtc.connect")
          send({ type: "rtc.offer", gen: notice.gen, sdp: "offer" });
        if (notice.type === "rtc.answer")
          send({ type: "rtc.state", gen: notice.gen, state: "open" });
        if (notice.type === "rtc.request" && notice.route === "exchange") {
          exchanges.push(notice.wire);
          send({
            type: "rtc.response",
            id: notice.id,
            status: 200,
            ok: true,
            body: new ArrayBuffer(0),
          });
        }
      },
    };
    vi.stubGlobal("self", scope);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const wire: unknown = JSON.parse(String(init.body));
      if (url.endsWith("/events")) relayStreams.push(wire);
      else exchanges.push(wire);
      return new Response("");
    });
    try {
      await import("./remote.worker");
      send({ type: "rtc.pref", enabled: true, supported: true });
      send({ type: "resume", hostId: "host" });
      await vi.advanceTimersByTimeAsync(0);
      send({ type: "select", id: "t1", hostId: "host" });
      await vi.advanceTimersByTimeAsync(0);
      const stream = notices.find((item) => item.type === "rtc.request" && item.route === "events");
      if (stream?.type !== "rtc.request") throw new Error("Missing WebRTC stream.");
      expect(notices).toContainEqual({ type: "outbox", items: [] });
      expect(relayStreams).toHaveLength(0);
      if (reason === "peer loss") send({ type: "rtc.state", gen: stream.gen, state: "closed" });
      else if (reason === "stream failure")
        send({ type: "rtc.end", id: stream.id, error: "WebRTC closed." });
      else send({ type: "rtc.pref", enabled: false });
      // Drain the bridge callbacks without advancing to the next scheduled heartbeat.
      await vi.advanceTimersByTimeAsync(0);
      expect(relayStreams).toEqual([
        { op: "stream.thread", args: { threadId: "t1", afterSequence: 7 } },
      ]);
      expect(exchanges.filter((item) => (item as { op: string }).op === "message.send")).toEqual([
        { op: "message.send", args: { commandId: "pending", threadId: "t1" } },
      ]);
      expect(notices.filter((item) => item.type === "error")).toEqual([]);
    } finally {
      send({ type: "visible", active: false });
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);

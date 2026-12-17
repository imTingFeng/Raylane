// @effect-diagnostics nodeBuiltinImport:off -- Verify yamux RST cancellation over a real loopback WebSocket.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { WebSocketServer, type WebSocket } from "ws";
import { beginPair, sealRequest } from "@cobyte/surface-bridge/remote";
import { RemoteGateway } from "./index.ts";
import { connectRelay } from "./relay.ts";

const HEADER_SIZE = 12;
const TYPE_DATA = 0x0;
const TYPE_WINDOW_UPDATE = 0x1;
const FLAG_SYN = 0x1;
const FLAG_RST = 0x8;

function buildFrame(
  type: number,
  flags: number,
  streamId: number,
  length: number,
  payload?: Buffer,
): Buffer {
  const buf = Buffer.alloc(HEADER_SIZE + (payload?.length ?? 0));
  buf.writeUInt8(0, 0);
  buf.writeUInt8(type, 1);
  buf.writeUInt16BE(flags, 2);
  buf.writeUInt32BE(streamId >>> 0, 4);
  buf.writeUInt32BE(length >>> 0, 8);
  payload?.copy(buf, HEADER_SIZE);
  return buf;
}

describe("relay transport", () => {
  let wss: WebSocketServer | null = null;
  let controller: AbortController | null = null;

  afterEach(async () => {
    controller?.abort();
    controller = null;
    if (wss) {
      await new Promise<void>((resolve) => wss?.close(() => resolve()));
      wss = null;
    }
  });

  it.each(["connected", "error"])(
    "rechecks egress after a reset and reports %s on the next handshake",
    async (expected) => {
      const gateway = new RemoteGateway({ audit: async () => {}, dispatch: async () => ({}) });
      controller = new AbortController();
      let attempts = 0;
      let checks = 0;
      wss = new WebSocketServer({
        host: "127.0.0.1",
        port: 0,
        verifyClient(info, done) {
          if (++attempts === 1) info.req.socket.destroy();
          else if (expected === "connected") done(true);
          else done(false, 403);
        },
      });
      await NodeEvents.EventEmitter.once(wss, "listening");
      const addr = wss.address();
      if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
      const states: string[] = [];
      const settled = Promise.withResolvers<void>();
      await connectRelay(
        {
          url: "ws://127.0.0.1:" + addr.port,
          hostToken: NodeCrypto.randomBytes(32).toString("base64url"),
          routeToken: NodeCrypto.randomBytes(32).toString("base64url"),
          retryInitialConnect: "network",
          authorizeEgress: async () => {
            checks++;
          },
          onStateChange: ({ state }) => {
            states.push(state);
            if (state === "connected" || state === "error") settled.resolve();
          },
        },
        gateway,
        controller.signal,
      );
      expect(states).toEqual(["connecting", "reconnecting"]);
      await settled.promise;
      expect(states).toEqual(["connecting", "reconnecting", expected]);
      expect(attempts).toBe(2);
      expect(checks).toBe(2);
    },
  );

  it("rejects policy and authentication errors without treating them as a temporary outage", async () => {
    const gateway = new RemoteGateway({ audit: async () => {}, dispatch: async () => ({}) });
    controller = new AbortController();
    let attempts = 0;
    wss = new WebSocketServer({
      host: "127.0.0.1",
      port: 0,
      verifyClient(_info, done) {
        attempts++;
        done(false, 401);
      },
    });
    await NodeEvents.EventEmitter.once(wss, "listening");
    const addr = wss.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    const states: string[] = [];
    let denied = true;
    const dial = (signal: AbortSignal) =>
      connectRelay(
        {
          url: "ws://127.0.0.1:" + addr.port,
          hostToken: NodeCrypto.randomBytes(32).toString("base64url"),
          routeToken: NodeCrypto.randomBytes(32).toString("base64url"),
          retryInitialConnect: "network",
          authorizeEgress: async () => {
            if (denied) throw Object.assign(new Error("Policy denied"), { code: "ECONNRESET" });
          },
          onStateChange: ({ state }) => states.push(state),
        },
        gateway,
        signal,
      );
    await expect(dial(controller.signal)).rejects.toThrow("Policy denied");
    expect(attempts).toBe(0);
    denied = false;
    await expect(dial(controller.signal)).rejects.toThrow("401");
    expect(attempts).toBe(1);
    expect(states).toEqual(["connecting", "error", "connecting", "error"]);
  });

  it("aborts a quiet SSE subscription and runs its finally immediately on a bare yamux RST", async () => {
    let finallyRan = false;
    let resolveFinally!: () => void;
    const finallyPromise = new Promise<void>((resolve) => {
      resolveFinally = resolve;
    });
    let resolveFirstEvent!: () => void;
    const firstEventSent = new Promise<void>((resolve) => {
      resolveFirstEvent = resolve;
    });

    const gateway = new RemoteGateway({
      audit: async () => {},
      dispatch: async () => ({ ok: true }),
      stream: async function* (_params, { signal }) {
        try {
          yield { seq: 1 };
          resolveFirstEvent();
          await new Promise<void>((resolve) => {
            if (signal.aborted) {
              resolve();
              return;
            }
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        } finally {
          finallyRan = true;
          resolveFinally();
        }
      },
    });

    gateway.enable();
    const invite = await gateway.invite();
    const pair = await beginPair(invite);
    await gateway.handle(pair.hello);
    await gateway.confirm(pair.session.deviceId, pair.sas);
    await gateway.handle(await sealRequest(pair.session, "pair.confirm", { sas: pair.sas }));

    const eventsWire = await sealRequest(pair.session, "stream.thread", { threadId: "t1" });
    const bodyBytes = Buffer.from(JSON.stringify(eventsWire));
    const httpRequest = Buffer.concat([
      Buffer.from(
        `POST /v1/remote/events HTTP/1.1\r\nHost: remote-gateway\r\nContent-Type: application/octet-stream\r\nContent-Length: ${bodyBytes.length}\r\nConnection: close\r\n\r\n`,
      ),
      bodyBytes,
    ]);

    let hostSocket!: WebSocket;
    let resolveConnected!: () => void;
    const connected = new Promise<void>((resolve) => {
      resolveConnected = resolve;
    });
    wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => wss!.once("listening", () => resolve()));
    wss.on("connection", (ws) => {
      hostSocket = ws;
      resolveConnected();
    });

    const addr = wss.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");

    controller = new AbortController();
    const routeToken = NodeCrypto.randomBytes(24).toString("base64url");
    await connectRelay(
      {
        url: `ws://127.0.0.1:${addr.port}`,
        hostToken: "test-operator-secret-0123456789abcdef",
        routeToken,
        authorizeEgress: async () => {},
      },
      gateway,
      controller.signal,
    );
    await connected;

    // Open yamux stream 1 and send the SSE HTTP/1.1 request.
    hostSocket.send(
      Buffer.concat([
        buildFrame(TYPE_WINDOW_UPDATE, FLAG_SYN, 1, 0),
        buildFrame(TYPE_DATA, 0, 1, httpRequest.length, httpRequest),
      ]),
    );
    await firstEventSent;
    expect(finallyRan).toBe(false);

    // Send a BARE yamux RST (no FIN) — yamux-js alone would silently drop stream 1 without firing close/end/error.
    hostSocket.send(buildFrame(TYPE_WINDOW_UPDATE, FLAG_RST, 1, 0));

    await finallyPromise;
    expect(finallyRan).toBe(true);
  });
});

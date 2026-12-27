// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off globalFetch:off -- Verify DesktopRelayTunnel HTTP + WebSocket multiplexing, credit flow control, and zero-drop transport handover.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { RelayClientConnector, RelayClientSnapshot } from "@raylane/surface-bridge/client";
import { RelayHttpError } from "@raylane/surface-bridge/client";
import {
  base64ToBytes,
  bytesToBase64,
  type TunnelDownFrame,
  type TunnelPushParams,
  type TunnelPushReply,
  type TunnelStreamParams,
} from "@raylane/surface-bridge/tunnel";
import { DesktopRelayTunnel } from "./DesktopRelayTunnel.ts";

/** Minimal RFC 6455 text echo handler over Node's raw HTTP upgrade socket (zero external deps). */
function attachEchoWebSocket(server: NodeHttp.Server): () => void {
  const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  const sockets = new Set<NodeNet.Socket>();
  server.on("upgrade", (req, socket) => {
    const key = req.headers["sec-websocket-key"];
    if (req.url !== "/ws" || typeof key !== "string") {
      socket.destroy();
      return;
    }
    sockets.add(socket as NodeNet.Socket);
    socket.once("close", () => sockets.delete(socket as NodeNet.Socket));
    const accept = NodeCrypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0]! & 0x0f;
        const masked = (buf[1]! & 0x80) !== 0;
        let len = buf[1]! & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const mask = masked ? buf.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const payload = Buffer.from(buf.subarray(offset, offset + len));
        if (mask) {
          for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!;
        }
        buf = buf.subarray(offset + len);
        if (opcode === 0x08) {
          socket.end();
          return;
        }
        if (opcode === 0x01) {
          const reply = Buffer.from(`echo:${payload.toString("utf8")}`, "utf8");
          const header =
            reply.length < 126
              ? Buffer.from([0x81, reply.length])
              : Buffer.from([0x81, 126, (reply.length >> 8) & 0xff, reply.length & 0xff]);
          socket.write(Buffer.concat([header, reply]));
        }
      }
    });
  });
  return () => {
    for (const s of sockets) s.destroy();
    sockets.clear();
  };
}

function makeFakeHostBridge(targetPort: number) {
  const streams = new Map<number, NodeNet.Socket>();
  const replay: TunnelDownFrame[] = [];
  let lastSeq = 0;
  let lastPushSeq = 0;
  let streamOpens = 0;
  let waiter: (() => void) | undefined;
  let denyWith403 = false;
  const firstClose = Promise.withResolvers<void>();

  const wake = () => {
    const fn = waiter;
    waiter = undefined;
    fn?.();
  };

  const enqueue = (factory: (seq: number) => TunnelDownFrame) => {
    const seq = ++lastSeq;
    replay.push(factory(seq));
    wake();
  };

  const connector = {
    getSnapshot: () =>
      ({
        phase: "connected",
        access: "full",
        tunnelEnabled: true,
        transportMode: "webrtc",
      }) as RelayClientSnapshot,
    pushTunnel: async (params: TunnelPushParams): Promise<TunnelPushReply> => {
      if (denyWith403) throw new RelayHttpError(403, "Full access revoked");
      if (params.pushSeq <= lastPushSeq) {
        return { ok: true, duplicate: true, appliedPushSeq: lastPushSeq };
      }
      lastPushSeq = params.pushSeq;
      for (const frame of params.frames) {
        if (frame.op === "open") {
          const socket = NodeNet.createConnection({ host: "127.0.0.1", port: targetPort });
          streams.set(frame.streamId, socket);
          socket.on("data", (chunk: Buffer) => {
            enqueue((seq) => ({
              seq,
              kind: "data",
              streamId: frame.streamId,
              b64: bytesToBase64(chunk),
            }));
          });
          socket.on("end", () => {
            enqueue((seq) => ({ seq, kind: "eof", streamId: frame.streamId }));
          });
          socket.on("close", () => {
            streams.delete(frame.streamId);
            enqueue((seq) => ({ seq, kind: "close", streamId: frame.streamId }));
          });
        } else if (frame.op === "data") {
          streams.get(frame.streamId)?.write(base64ToBytes(frame.b64));
        } else if (frame.op === "eof") {
          streams.get(frame.streamId)?.end();
        } else if (frame.op === "close") {
          streams.get(frame.streamId)?.destroy();
          streams.delete(frame.streamId);
        }
      }
      return { ok: true, appliedPushSeq: lastPushSeq };
    },
    openTunnelStream: async function* (
      params: TunnelStreamParams,
      signal: AbortSignal,
    ): AsyncGenerator<TunnelDownFrame, void> {
      if (denyWith403) throw new RelayHttpError(403, "Full access revoked");
      streamOpens += 1;
      const onAbort = () => wake();
      signal.addEventListener("abort", onAbort, { once: true });
      let cursor = params.afterSeq;
      try {
        yield { seq: 0, kind: "ready", tunnelSessionId: params.tunnelSessionId };
        while (!signal.aborted) {
          let sent = false;
          for (const frame of replay) {
            if (frame.seq <= cursor) continue;
            cursor = frame.seq;
            sent = true;
            yield frame;
            if (frame.kind === "close") firstClose.resolve();
            if (signal.aborted) return;
          }
          if (sent) continue;
          await new Promise<void>((resolve) => {
            if (signal.aborted) {
              resolve();
              return;
            }
            waiter = resolve;
          });
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    },
  } as unknown as RelayClientConnector;

  return {
    connector,
    firstClose: firstClose.promise,
    getStreamOpens: () => streamOpens,
    setDenyWith403: () => {
      denyWith403 = true;
    },
    destroyAll: () => {
      for (const s of streams.values()) s.destroy();
      streams.clear();
      wake();
    },
  };
}

describe("DesktopRelayTunnel", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  async function connectLoopback(onConnection: (socket: NodeNet.Socket) => void) {
    const server = NodeNet.createServer(onConnection);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    const bridge = makeFakeHostBridge(addr.port);
    cleanups.push(() => bridge.destroyAll());
    const tunnel = new DesktopRelayTunnel(bridge.connector);
    cleanups.push(() => tunnel.stop());
    const endpoint = await tunnel.start();
    const client = NodeNet.createConnection({ host: "127.0.0.1", port: endpoint.port });
    cleanups.push(() => {
      client.destroy();
    });
    return { bridge, client };
  }

  it("drains a normal host close before disconnecting a slow local reader", async () => {
    const size = 8 * 1024 * 1024;
    const { bridge, client } = await connectLoopback((socket) => {
      socket.end(Buffer.alloc(size, 0x7a));
    });

    // Hold the reader until both EOF and close have reached the tunnel with writes still queued.
    client.pause();
    await bridge.firstClose;
    let received = 0;
    for await (const chunk of client) received += chunk.byteLength;
    expect(received).toBe(size);
  });

  it("cancels a blocked upload so another stream can open without resetting the tunnel", async () => {
    const { bridge, client } = await connectLoopback((socket) => socket.resume());
    const send = bridge.connector.pushTunnel.bind(bridge.connector);
    const blocked = Promise.withResolvers<TunnelPushParams>();
    const cancelled = Promise.withResolvers<TunnelPushParams>();
    const reopened = Promise.withResolvers<TunnelPushParams>();
    vi.spyOn(bridge.connector, "pushTunnel").mockImplementation(async (params) => {
      const reply = await send(params);
      if (params.frames.some((frame) => frame.op === "data")) {
        blocked.resolve(params);
        await cancelled.promise;
      }
      if (params.frames.some((frame) => frame.op === "close" && frame.streamId === 1)) {
        cancelled.resolve(params);
      }
      if (params.frames.some((frame) => frame.op === "open" && frame.streamId === 2)) {
        reopened.resolve(params);
      }
      return reply;
    });

    client.write("blocked");
    const upload = await blocked.promise;
    const port = client.remotePort!;
    client.destroy();
    const next = NodeNet.createConnection({ host: "127.0.0.1", port });
    cleanups.push(() => {
      next.destroy();
    });
    const close = await cancelled.promise;
    const open = await reopened.promise;
    expect(close.frames).toEqual([{ op: "close", streamId: 1 }]);
    expect(close.pushSeq).toBe(upload.pushSeq + 1);
    expect(open.pushSeq).toBe(close.pushSeq + 1);
    expect(open.tunnelSessionId).toBe(upload.tunnelSessionId);
  });

  it("returns downstream credit while the host is still draining an upload", async () => {
    const { bridge, client } = await connectLoopback((socket) => {
      socket.pipe(socket);
    });
    const send = bridge.connector.pushTunnel.bind(bridge.connector);
    const credit = Promise.withResolvers<TunnelPushParams>();
    const drained = Promise.withResolvers<void>();
    let uploadSeq = 0;
    let overtakingControl: TunnelPushParams | undefined;
    vi.spyOn(bridge.connector, "pushTunnel").mockImplementation(async (params) => {
      if (params.credits?.length && !overtakingControl) {
        overtakingControl = params;
        throw new RelayHttpError(409, "Out-of-order tunnel push sequence.");
      }
      const reply = await send(params);
      if (params.frames.some((frame) => frame.op === "data")) {
        uploadSeq = params.pushSeq;
        await credit.promise;
        drained.resolve();
      } else if (params.credits?.length) {
        credit.resolve(params);
      }
      return reply;
    });
    client.resume();
    client.write("ping");

    const control = await credit.promise;
    expect(control).toEqual(overtakingControl);
    expect(control.frames).toEqual([]);
    expect(control.pushSeq).toBe(uploadSeq + 1);
    expect(control.ackSeq).toBe(1);
    expect(control.credits).toEqual([[1, 4]]);
    await drained.promise;
  });

  it("multiplexes HTTP + 192 KiB blob + WebSocket and survives live transport handover without dropping the WebSocket", async () => {
    const httpServer = NodeHttp.createServer((req, res) => {
      if (req.url === "/.well-known/raylane/environment") {
        const body = JSON.stringify({ environmentId: "env-7000k", label: "Home 7000K" });
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(body)),
        });
        res.end(body);
        return;
      }
      if (req.url === "/blob") {
        const buf = Buffer.alloc(192 * 1024, 0x7a);
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(buf.byteLength),
        });
        res.end(buf);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });
    const closeWsSockets = attachEchoWebSocket(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    cleanups.push(async () => {
      closeWsSockets();
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") throw new Error("Expected TCP address");

    const bridge = makeFakeHostBridge(addr.port);
    cleanups.push(() => bridge.destroyAll());

    let closedReason: string | undefined;
    const tunnel = new DesktopRelayTunnel(bridge.connector, {
      onClosed: (reason) => {
        closedReason = reason;
      },
    });
    cleanups.push(() => tunnel.stop());
    const endpoint = await tunnel.start();

    // 1. Standard HTTP fetch + 192 KiB blob
    const descRes = await fetch(`${endpoint.httpBaseUrl}/.well-known/raylane/environment`);
    expect(descRes.status).toBe(200);
    expect(await descRes.json()).toEqual({ environmentId: "env-7000k", label: "Home 7000K" });

    const blobRes = await fetch(`${endpoint.httpBaseUrl}/blob`);
    expect(blobRes.status).toBe(200);
    expect((await blobRes.arrayBuffer()).byteLength).toBe(192 * 1024);

    // 2. Live WebSocket over tunnel
    const ws = new globalThis.WebSocket(`${endpoint.wsBaseUrl}/ws`);
    cleanups.push(() => {
      if (
        ws.readyState === globalThis.WebSocket.OPEN ||
        ws.readyState === globalThis.WebSocket.CONNECTING
      ) {
        ws.close();
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("WebSocket open failed")), {
        once: true,
      });
    });
    const sendAndWait = (payload: string) =>
      new Promise<string>((resolve, reject) => {
        const onMsg = (event: MessageEvent) => {
          ws.removeEventListener("error", onErr);
          resolve(String(event.data));
        };
        const onErr = () => {
          ws.removeEventListener("message", onMsg);
          reject(new Error("WebSocket error"));
        };
        ws.addEventListener("message", onMsg, { once: true });
        ws.addEventListener("error", onErr, { once: true });
        ws.send(payload);
      });

    expect(await sendAndWait("hello-p2p")).toBe("echo:hello-p2p");

    // 3. Trigger live transport handover (WebRTC <-> Relay) -> stream re-opens with afterSeq, WebSocket stays OPEN!
    const beforeOpens = bridge.getStreamOpens();
    tunnel.notifyTransportChanged();
    await expect
      .poll(() => bridge.getStreamOpens(), { timeout: 3_000 })
      .toBeGreaterThan(beforeOpens);
    expect(ws.readyState).toBe(globalThis.WebSocket.OPEN);
    expect(await sendAndWait("survived-handover")).toBe("echo:survived-handover");

    // 4. Access revocation (403) shuts down the tunnel cleanly.
    bridge.setDenyWith403();
    tunnel.notifyTransportChanged();
    await expect.poll(() => tunnel.getEndpoint(), { timeout: 3_000 }).toBeNull();
    expect(closedReason).toContain("Full control");
  });
});

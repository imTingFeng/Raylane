// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- Verify E2EE multiplexed loopback TCP tunnel over WebRTC + Relay failover, backpressure, and full-access gating.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { RelayClientConnector } from "@raylane/surface-bridge/client";
import { createNodeRtcPeer } from "@raylane/surface-bridge/rtc-node";
import { decodeRemoteBody, encodeRemoteReply } from "@raylane/surface-bridge/transport";
import {
  TUNNEL_MAX_BATCH_BYTES,
  TUNNEL_MAX_BATCH_FRAMES,
  TUNNEL_MAX_REPLAY_FRAMES,
  TUNNEL_MAX_FRAME_BYTES,
  base64ToBytes,
  bytesToBase64,
  type TunnelDownFrame,
  type TunnelUpFrame,
} from "@raylane/surface-bridge/tunnel";
import { RemoteGateway } from "./index.ts";
import { RemoteTunnelManager } from "./tunnel.ts";

function randomRouteToken(): string {
  return NodeCrypto.randomBytes(16).toString("hex");
}

function makeTestFetch(gateway: RemoteGateway, routeToken: string): typeof fetch {
  return async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") !== `Bearer ${routeToken}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    const rawBytes =
      typeof init?.body === "string"
        ? new TextEncoder().encode(init.body)
        : init?.body instanceof Uint8Array
          ? init.body
          : new Uint8Array();
    const decoded =
      rawBytes.byteLength > 0 ? decodeRemoteBody(rawBytes) : { compact: false, wire: {} };
    if (url.pathname === "/v1/remote/exchange") {
      try {
        const reply = await gateway.handle(decoded.wire, "relay");
        return decoded.compact
          ? new Response(encodeRemoteReply(reply), {
              status: 200,
              headers: { "Content-Type": "application/octet-stream" },
            })
          : new Response(JSON.stringify(reply), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
      } catch (error) {
        const status =
          error instanceof Error && "status" in error && typeof error.status === "number"
            ? error.status
            : 500;
        return new Response(error instanceof Error ? error.message : "Error", { status });
      }
    }
    if (url.pathname === "/v1/remote/events") {
      try {
        const controller = new AbortController();
        const signal = init?.signal
          ? AbortSignal.any([init.signal, controller.signal])
          : controller.signal;
        const stream = await gateway.openEvents(decoded.wire, signal);
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(sink) {
            try {
              for await (const frame of stream) {
                sink.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
              }
              sink.close();
            } catch {
              try {
                sink.close();
              } catch {
                // ignore
              }
            }
          },
          cancel() {
            controller.abort();
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      } catch (error) {
        const status =
          error instanceof Error && "status" in error && typeof error.status === "number"
            ? error.status
            : 500;
        return new Response(error instanceof Error ? error.message : "Error", { status });
      }
    }
    return new Response("Not Found", { status: 404 });
  };
}

function dialLocal(port: number, signal: AbortSignal): Promise<NodeNet.Socket> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const socket = NodeNet.createConnection({ host: "127.0.0.1", port });
    const onAbort = () => {
      socket.destroy();
      reject(new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    socket.once("connect", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(socket);
    });
    socket.once("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
  });
}

describe("RemoteTunnelManager & RelayClientConnector E2EE tunnel", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it.each(["drain", "close"] as const)(
    "holds a stalled upload and its retry until socket %s without writing twice",
    async (event) => {
      const socket = new NodeNet.Socket();
      const attempted = Promise.withResolvers<void>();
      const write = vi.spyOn(socket, "write").mockImplementation(() => {
        attempted.resolve();
        return false;
      });
      const manager = new RemoteTunnelManager({ dial: async () => socket });
      cleanups.push(() => manager.closeAll());
      const tunnelSessionId = "session_0123456789abcdef";
      await manager.push("device", {
        tunnelSessionId,
        pushSeq: 1,
        ackSeq: 0,
        frames: [{ op: "open", streamId: 1 }],
      });
      const batch = {
        tunnelSessionId,
        pushSeq: 2,
        ackSeq: 0,
        frames: [{ op: "data", streamId: 1, b64: bytesToBase64(new Uint8Array(1024)) }],
      };
      const acknowledged = vi.fn();
      const first = manager.push("device", batch);
      const retry = manager.push("device", batch);
      void first.then(acknowledged);
      void retry.then(acknowledged);
      await attempted.promise;
      expect(write).toHaveBeenCalledTimes(1);
      expect(acknowledged).not.toHaveBeenCalled();

      const control = await manager.push("device", {
        tunnelSessionId,
        pushSeq: 3,
        ackSeq: 0,
        credits: [[1, 1024]],
        frames: [],
      });
      expect(control.appliedPushSeq).toBe(3);
      expect(acknowledged).not.toHaveBeenCalled();
      if (event === "close") socket.destroy();
      else socket.emit("drain");
      expect(await first).toEqual({ ok: true, appliedPushSeq: 2 });
      expect(await retry).toEqual({ ok: true, duplicate: true, appliedPushSeq: 2 });
      expect(write).toHaveBeenCalledTimes(1);
    },
  );

  it("acknowledges cancellation even when another host stream is still blocked", async () => {
    const sockets = [new NodeNet.Socket(), new NodeNet.Socket()];
    const attempted = Promise.withResolvers<void>();
    const write = vi.fn(() => {
      attempted.resolve();
      return false;
    });
    for (const socket of sockets) vi.spyOn(socket, "write").mockImplementation(write);
    let dial = 0;
    const manager = new RemoteTunnelManager({ dial: async () => sockets[dial++]! });
    cleanups.push(() => manager.closeAll());
    const session = { tunnelSessionId: "session_0123456789abcdef", ackSeq: 0 };
    const ids = [1, 2];
    await manager.push("device", {
      ...session,
      pushSeq: 1,
      frames: ids.map((streamId) => ({ op: "open", streamId })),
    });
    const upload = manager.push("device", {
      ...session,
      pushSeq: 2,
      frames: ids.map((streamId) => ({ op: "data", streamId, b64: "AQ==" })),
    });
    await attempted.promise;
    for (const streamId of ids) {
      await manager.push("device", {
        ...session,
        pushSeq: streamId + 2,
        frames: [{ op: "close", streamId }],
      });
      expect(sockets[streamId - 1]!.destroyed).toBe(true);
    }
    expect((await upload).appliedPushSeq).toBe(2);
  });

  it("closes an overfull connected stream before accepting more bytes", async () => {
    const socket = new NodeNet.Socket();
    const write = vi.spyOn(socket, "write").mockReturnValue(false);
    const manager = new RemoteTunnelManager({ dial: async () => socket });
    cleanups.push(() => manager.closeAll());
    const tunnelSessionId = "session_0123456789abcdef";
    await manager.push("device", {
      tunnelSessionId,
      pushSeq: 1,
      ackSeq: 0,
      frames: [{ op: "open", streamId: 1 }],
    });
    vi.spyOn(socket, "writableLength", "get").mockReturnValue(1024 * 1024);
    await manager.push("device", {
      tunnelSessionId,
      pushSeq: 2,
      ackSeq: 0,
      frames: [{ op: "data", streamId: 1, b64: bytesToBase64(new Uint8Array(1)) }],
    });
    expect(write).not.toHaveBeenCalled();
    expect(socket.destroyed).toBe(true);
    expect(manager.activeStreamCount).toBe(0);
    const reader = manager.openStream("device", { tunnelSessionId }, new AbortController().signal);
    expect((await reader.next()).value).toMatchObject({ kind: "ready" });
    expect((await reader.next()).value).toMatchObject({
      kind: "close",
      streamId: 1,
      reason: "buffer_overflow",
    });
    await reader.return();
  });

  it("keeps replay contiguous when a push acknowledges a suspended reader", async () => {
    const manager = new RemoteTunnelManager({
      maxStreams: 1,
      dial: async () => new NodeNet.Socket(),
    });
    cleanups.push(() => manager.closeAll());
    const tunnelSessionId = "session_0123456789abcdef";
    // The first open occupies the only slot. The next three queue synchronous close frames.
    await manager.push("device", {
      tunnelSessionId,
      pushSeq: 1,
      ackSeq: 0,
      frames: [1, 2, 3, 4].map((streamId) => ({ op: "open", streamId })),
    });
    const reader = manager.openStream("device", { tunnelSessionId }, new AbortController().signal);
    expect((await reader.next()).value).toMatchObject({ kind: "ready" });
    expect((await reader.next()).value).toMatchObject({ seq: 1, streamId: 2 });
    await manager.push("device", { tunnelSessionId, pushSeq: 2, ackSeq: 1, frames: [] });
    expect((await reader.next()).value).toMatchObject({ seq: 2, streamId: 3 });
    expect((await reader.next()).value).toMatchObject({ seq: 3, streamId: 4 });
    await reader.return();
  });

  it("resets an active reader when the replay queue evicts an unread frame", async () => {
    const manager = new RemoteTunnelManager({
      maxStreams: 1,
      dial: async () => new NodeNet.Socket(),
    });
    cleanups.push(() => manager.closeAll());
    const tunnelSessionId = "session_0123456789abcdef";
    let pushSeq = 0;
    let streamId = 0;
    const open = (count: number) =>
      manager.push("device", {
        tunnelSessionId,
        pushSeq: ++pushSeq,
        ackSeq: 0,
        frames: Array.from({ length: count }, () => ({ op: "open", streamId: ++streamId })),
      });
    await open(2);
    const reader = manager.openStream("device", { tunnelSessionId }, new AbortController().signal);
    expect((await reader.next()).value).toMatchObject({ kind: "ready" });
    expect((await reader.next()).value).toMatchObject({ seq: 1 });
    // One stream holds the slot. Every further open queues a close while the reader is suspended.
    for (
      let remaining = TUNNEL_MAX_REPLAY_FRAMES + 1;
      remaining > 0;
      remaining -= TUNNEL_MAX_BATCH_FRAMES
    ) {
      await open(Math.min(remaining, TUNNEL_MAX_BATCH_FRAMES));
    }
    expect((await reader.next()).value).toEqual({ seq: 0, kind: "reset", reason: "replay_gap" });
    expect((await reader.next()).done).toBe(true);
    expect(manager.activeSessionCount).toBe(0);
  });

  it("applies the decoded byte limits to padded frames and batches", async () => {
    const manager = new RemoteTunnelManager({ dial: async () => new NodeNet.Socket() });
    cleanups.push(() => manager.closeAll());
    const data = (size: number) => ({
      op: "data",
      streamId: 1,
      b64: bytesToBase64(new Uint8Array(size)),
    });
    const push = (frames: ReturnType<typeof data>[]) =>
      manager.push("device", {
        tunnelSessionId: "session_0123456789abcdef",
        pushSeq: 1,
        ackSeq: 0,
        frames,
      });
    const full = Array.from({ length: TUNNEL_MAX_BATCH_BYTES / TUNNEL_MAX_FRAME_BYTES }, () =>
      data(TUNNEL_MAX_FRAME_BYTES),
    );
    await expect(push([data(TUNNEL_MAX_FRAME_BYTES + 1)])).rejects.toThrow(/frame exceeds limit/u);
    await expect(push([...full, data(1)])).rejects.toThrow(/batch exceeds byte limit/u);
    expect(await push(full)).toMatchObject({ appliedPushSeq: 1 });
  });

  async function createHarness(options?: {
    access?: "read" | "chat" | "full";
    enableWebRtc?: boolean;
  }) {
    // Local HTTP + echo TCP server simulating the host's Raylane server on 127.0.0.1.
    const httpServer = NodeHttp.createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, env: "host-env-1" }));
        return;
      }
      if (req.url === "/large") {
        const payload = Buffer.alloc(180 * 1024, 0x61);
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(payload.byteLength),
        });
        res.end(payload);
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(Buffer.concat(chunks));
      });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => httpServer.close(() => resolve())));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP address");
    const targetPort = address.port;

    const audits: string[] = [];
    const routeToken = randomRouteToken();
    const webRtcOn = options?.enableWebRtc ?? true;
    const gateway = new RemoteGateway({
      audit: async (event) => {
        audits.push(event);
      },
      hostInfo: async () => ({
        environmentId: "env-host-1",
        label: "Home 7000K",
        serverVersion: "0.1.0-test",
      }),
      dispatch: async (op, _params, context) => {
        if (op === "hb") return { seq: 1, av: 0, access: context.access, tunnelEnabled: true };
        if (op === "sync.shell") return { seq: 1, projects: [], threads: [] };
        throw new Error(`Unexpected op ${op}`);
      },
      webRtc: {
        isEnabled: () => webRtcOn,
        createPeer: (host) => createNodeRtcPeer(host, { loopbackOnly: true }),
      },
      tunnel: {
        dial: (signal) => dialLocal(targetPort, signal),
        issueBootstrap: async (context) => ({
          credential: `pair-cred-for-${context.deviceId}`,
          expiresAt: "2099-01-01T00:00:00.000Z",
          environmentId: "env-host-1",
          label: "Home 7000K",
          serverVersion: "0.1.0-test",
        }),
      },
    });
    gateway.enable();
    cleanups.push(() => gateway.shutdown());

    const invite = await gateway.invite();
    const connector = new RelayClientConnector({
      fetchImpl: makeTestFetch(gateway, routeToken),
      lanDirectEnabled: false,
      webRtcEnabled: webRtcOn,
      createPeer: (host) => createNodeRtcPeer(host, { loopbackOnly: true }),
    });
    cleanups.push(() => connector.destroy());

    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.test",
      routeToken,
      invite,
      hostLabel: "Home 7000K",
      environmentId: "env-host-1",
    });
    await gateway.confirm(begin.deviceId, begin.sas, options?.access ?? "full");
    await connector.confirmPairing(begin.sas);
    return { gateway, connector, audits, targetPort, deviceId: begin.deviceId };
  }

  it("denies tunnel ops to read/chat devices and allows full devices including bootstrap", async () => {
    const { gateway, connector, deviceId, audits } = await createHarness({
      access: "chat",
      enableWebRtc: false,
    });
    expect(connector.getSnapshot().access).toBe("chat");
    expect(connector.getSnapshot().tunnelEnabled).toBe(true);

    await expect(connector.requestTunnelBootstrap()).rejects.toThrow(/403/u);
    await expect(
      connector.pushTunnel({
        tunnelSessionId: "session_0123456789abcdef",
        pushSeq: 1,
        ackSeq: 0,
        frames: [{ op: "open", streamId: 1 }],
      }),
    ).rejects.toThrow(/403/u);

    // Upgrade device to full access on the host; next heartbeat propagates access="full".
    await gateway.setAccess(deviceId, "full");
    await connector.heartbeat();
    expect(connector.getSnapshot().access).toBe("full");

    const bootstrap = await connector.requestTunnelBootstrap();
    expect(bootstrap.credential).toBe(`pair-cred-for-${deviceId}`);
    expect(bootstrap.environmentId).toBe("env-host-1");
    expect(audits).toContain("remote.tunnel.bootstrap");
  });

  it("tunnels HTTP requests (>180 KiB) over WebRTC P2P with credit flow control and closes on access downgrade", async () => {
    const { gateway, connector, deviceId } = await createHarness({
      access: "full",
      enableWebRtc: true,
    });
    expect(connector.getSnapshot().transportMode).toBe("webrtc");
    expect(connector.getSnapshot().access).toBe("full");

    const tunnelSessionId = "sess_webrtc_0123456789ab";
    const streamAbort = new AbortController();
    const collected = new Map<number, Buffer[]>();
    const closed = new Set<number>();
    let lastSeq = 0;

    const reader = (async () => {
      for await (const frame of connector.openTunnelStream(
        { tunnelSessionId, afterSeq: 0 },
        streamAbort.signal,
      )) {
        if (frame.seq > 0) lastSeq = frame.seq;
        if (frame.kind === "data") {
          const buf = Buffer.from(base64ToBytes(frame.b64));
          const list = collected.get(frame.streamId) ?? [];
          list.push(buf);
          collected.set(frame.streamId, list);
          // Replenish stream credit + ack
          void connector
            .pushTunnel({
              tunnelSessionId,
              pushSeq: 2,
              ackSeq: lastSeq,
              credits: [[frame.streamId, buf.byteLength]],
              frames: [],
            })
            .catch(() => undefined);
        } else if (frame.kind === "eof" || frame.kind === "close") {
          closed.add(frame.streamId);
          if (frame.streamId === 1) break;
        }
      }
    })();

    // Give stream time to register ready
    const reqBytes = Buffer.from(
      "GET /large HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      "utf8",
    );
    const frames: TunnelUpFrame[] = [
      { op: "open", streamId: 1 },
      { op: "data", streamId: 1, b64: bytesToBase64(reqBytes) },
      { op: "eof", streamId: 1 },
    ];
    const reply = await connector.pushTunnel({
      tunnelSessionId,
      pushSeq: 1,
      ackSeq: 0,
      frames,
    });
    expect(reply.ok).toBe(true);
    expect(reply.appliedPushSeq).toBe(1);

    // Duplicate pushSeq is idempotent
    const dup = await connector.pushTunnel({
      tunnelSessionId,
      pushSeq: 1,
      ackSeq: 0,
      frames,
    });
    expect(dup.duplicate).toBe(true);

    await reader;
    streamAbort.abort();
    const fullResponse = Buffer.concat(collected.get(1) ?? []);
    const headerEnd = fullResponse.indexOf("\r\n\r\n");
    expect(headerEnd).toBeGreaterThan(0);
    expect(fullResponse.subarray(0, headerEnd).toString("utf8")).toContain("200 OK");
    expect(fullResponse.subarray(headerEnd + 4).byteLength).toBe(180 * 1024);
    expect(closed.has(1)).toBe(true);

    // Downgrade access below full -> immediately closes tunnel sessions on host.
    await gateway.setAccess(deviceId, "chat");
    await expect(
      connector.pushTunnel({
        tunnelSessionId,
        pushSeq: 3,
        ackSeq: lastSeq,
        frames: [{ op: "open", streamId: 2 }],
      }),
    ).rejects.toThrow(/403/u);
  });

  it("resumes an active TCP tunnel stream across WebRTC drop to Relay without losing bytes", async () => {
    const { gateway, connector } = await createHarness({
      access: "full",
      enableWebRtc: true,
    });
    expect(connector.getSnapshot().transportMode).toBe("webrtc");

    const tunnelSessionId = "sess_failover_0123456789";
    let lastSeq = 0;
    const chunks: Buffer[] = [];
    let gotReady = false;

    const firstAbort = new AbortController();
    const firstStream = (async () => {
      try {
        for await (const frame of connector.openTunnelStream(
          { tunnelSessionId, afterSeq: 0 },
          firstAbort.signal,
        )) {
          if (frame.kind === "ready") {
            gotReady = true;
            // Force WebRTC drop right after stream is live on host.
            gateway.closeWebRtc();
          } else if (frame.seq > 0) {
            lastSeq = frame.seq;
            if (frame.kind === "data") chunks.push(Buffer.from(base64ToBytes(frame.b64)));
          }
        }
      } catch {
        // Expected when WebRTC closes mid-stream.
      }
    })();

    // Wait for WebRTC drop to switch connector back to Relay
    await expect
      .poll(() => gotReady && connector.getSnapshot().transportMode === "relay", { timeout: 5_000 })
      .toBe(true);
    firstAbort.abort();
    await firstStream;
    expect(connector.getSnapshot().transportMode).toBe("relay");

    // Push request over Relay fallback (same tunnelSessionId!)
    const reqBytes = Buffer.from(
      "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      "utf8",
    );
    await connector.pushTunnel({
      tunnelSessionId,
      pushSeq: 1,
      ackSeq: lastSeq,
      frames: [
        { op: "open", streamId: 7 },
        { op: "data", streamId: 7, b64: bytesToBase64(reqBytes) },
        { op: "eof", streamId: 7 },
      ],
    });

    // Resume tunnel.stream over Relay with afterSeq = lastSeq -> receives full response without losing frames!
    const resumeAbort = new AbortController();
    const framesSeen: TunnelDownFrame[] = [];
    for await (const frame of connector.openTunnelStream(
      { tunnelSessionId, afterSeq: lastSeq },
      resumeAbort.signal,
    )) {
      framesSeen.push(frame);
      if (frame.seq > 0) lastSeq = frame.seq;
      if (frame.kind === "data") chunks.push(Buffer.from(base64ToBytes(frame.b64)));
      if (frame.kind === "eof" || frame.kind === "close") break;
    }
    resumeAbort.abort();
    const text = Buffer.concat(chunks).toString("utf8");
    expect(text).toContain("200 OK");
    expect(text).toContain('"env":"host-env-1"');
    expect(framesSeen.some((f) => f.kind === "ready")).toBe(true);
  });
});

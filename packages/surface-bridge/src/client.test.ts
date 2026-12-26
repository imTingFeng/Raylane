// @effect-diagnostics cryptoRandomUUID:off -- Exercise real WebCrypto pairing and idempotent outbox behavior.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RelayClientConnector, type RelayClientEvent } from "./client.ts";
import {
  base64url,
  exchangeKeys,
  identityKeys,
  openRequest,
  parseRemoteInvitation,
  publicKey,
  receivePair,
  sealReply,
  type PairHello,
  type RemoteInvite,
  type RemoteRequest,
} from "./remote.ts";
import type { RtcPeer, RtcPeerOptions } from "./rtc.ts";
import { decodeRemoteBody, encodeRemoteReply, encodeRemoteRequest } from "./transport.ts";

const EPOCH = 1_800_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(EPOCH);
});

afterEach(() => {
  vi.useRealTimers();
});

async function createMockHost(webRtcEnabled = false) {
  const [hostExchange, hostIdentity] = await Promise.all([exchangeKeys(), identityKeys()]);
  const invite: RemoteInvite = {
    code: "0123456789abcdef0123456789abcdef",
    hostKey: await publicKey(hostExchange.publicKey),
    signingKey: await publicKey(hostIdentity.publicKey),
    expiresAt: EPOCH + 60_000,
  };
  let paired: Awaited<ReturnType<typeof receivePair>> | null = null;
  let forceExchangeStatus: number | null = null;
  let exchangeDelayGate: Promise<void> | null = null;
  const receivedOps: Array<{ op: string; params: Record<string, unknown> }> = [];
  let failOpStatus: Record<string, number> = {};
  let approvalVersion = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (exchangeDelayGate) {
      await exchangeDelayGate;
    }
    if (forceExchangeStatus !== null) {
      return new Response(null, { status: forceExchangeStatus });
    }
    const rawBody =
      typeof init?.body === "string"
        ? new TextEncoder().encode(init.body)
        : init?.body instanceof Uint8Array
          ? init.body
          : new Uint8Array();
    const { wire, compact } = decodeRemoteBody(rawBody);
    if (url.endsWith("/v1/remote/exchange")) {
      const candidate = wire as Partial<PairHello>;
      if (candidate.kind === "hello") {
        paired = await receivePair(invite, wire as PairHello, hostExchange.privateKey);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (!paired) return new Response(null, { status: 401 });
      const reqWire = wire as RemoteRequest;
      const req = await openRequest(paired.session, reqWire);
      const params = (req.params ?? {}) as Record<string, unknown>;
      receivedOps.push({ op: req.op, params });
      const forcedOp = failOpStatus[req.op];
      if (forcedOp !== undefined) {
        return new Response(null, { status: forcedOp });
      }
      let result: unknown = { ok: true };
      if (req.op === "hb") result = { seq: 1, av: approvalVersion };
      else if (req.op === "host.info")
        result = { environmentId: "env-1", label: "Test Host", access: "chat", webRtcEnabled };
      else if (req.op === "rtc.offer") result = { sdp: "mock-answer-sdp" };
      else if (req.op === "sync.shell")
        result =
          params.afterSequence === 1 &&
          (params.afterApprovalVersion === undefined ||
            params.afterApprovalVersion === approvalVersion)
            ? { seq: 1, unchanged: true }
            : {
                seq: 1,
                projects: [{ id: "p1", title: "Proj" }],
                threads: [],
                approvalVersion,
                hostApprovals: approvalVersion ? [{ requestId: "review", status: "pending" }] : [],
              };
      else if (req.op === "sync.thread")
        result = { seq: 1, running: false, historyCursor: null, messages: [], cards: [] };
      else if (req.op === "message.send") result = { seq: 2 };
      else if (req.op === "thread.create")
        result = { threadId: `remote-${String(params.commandId)}`, seq: 2 };
      const sealed = await sealReply(paired.session, reqWire, result);
      return compact
        ? new Response(encodeRemoteReply(sealed), { status: 200 })
        : new Response(JSON.stringify(sealed), { status: 200 });
    }
    return new Response(null, { status: 404 });
  };

  return {
    invite,
    fetchImpl,
    receivedOps,
    setApprovalVersion: (version: number) => {
      approvalVersion = version;
    },
    setForceExchangeStatus: (status: number | null) => {
      forceExchangeStatus = status;
    },
    setExchangeDelayGate: (gate: Promise<void> | null) => {
      exchangeDelayGate = gate;
    },
    setFailOpStatus: (map: Record<string, number>) => {
      failOpStatus = map;
    },
  };
}

describe("RelayClientConnector invariants", () => {
  it("requires a valid route and honors an HTTPS API origin on split-site invitations", async () => {
    const { invite } = await createMockHost();
    const fragment = new URLSearchParams({ ...invite, expiresAt: String(invite.expiresAt) });
    const parse = () => parseRemoteInvitation("https://static.example/#" + fragment.toString());
    expect(parse).toThrow(/Relay/u);
    fragment.set("routeToken", "r".repeat(32));
    fragment.set("apiOrigin", "https://relay.example");
    expect(parse().endpointOrigin).toBe("https://relay.example");
    for (const value of [
      "http://relay.example",
      "https://evil@relay.example",
      "https://relay.example/path",
    ]) {
      fragment.set("apiOrigin", value);
      expect(parse).toThrow(/origin/u);
    }
  });

  it("does not pair or reopen a stream once a manual disconnect invalidates the request", async () => {
    const host = await createMockHost();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const connector = new RelayClientConnector({
      fetchImpl: async (...args) => {
        const response = await host.fetchImpl(...args);
        started.resolve();
        await release.promise;
        return response;
      },
    });
    const pairing = connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "r".repeat(32),
    });
    await started.promise;
    connector.disconnect();
    release.resolve();
    await expect(pairing).rejects.toThrow();
    await expect(connector.openThreadStream("thread")).rejects.toThrow();
    await expect(connector.heartbeat()).rejects.toThrow();
    expect(connector.getSnapshot().phase).toBe("disconnected");
    connector.destroy();
  });

  it("skips ICE when the host does not opt in, even with WebRTC enabled locally", async () => {
    const host = await createMockHost();
    const createPeer = vi.fn(async () => {
      throw new Error("Unexpected negotiation");
    });
    const connector = new RelayClientConnector({ fetchImpl: host.fetchImpl, createPeer });
    const pair = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "r".repeat(32),
    });
    await connector.confirmPairing(pair.sas);
    await connector.configureTransports({ lanDirectEnabled: false, webRtcEnabled: true });
    expect(createPeer).not.toHaveBeenCalled();
    expect(connector.getSnapshot().transportMode).toBe("relay");
    connector.destroy();
  });

  it("closes an unfinished ICE peer if a preference change supersedes it", async () => {
    const host = await createMockHost(true);
    const entered = Promise.withResolvers<void>();
    const exit = Promise.withResolvers<void>();
    const lifetime = new AbortController();
    const offer = vi.fn(async () => "invalid");
    const connector = new RelayClientConnector({
      fetchImpl: host.fetchImpl,
      createPeer: async () => {
        entered.resolve();
        await exit.promise;
        return {
          offer,
          open: Promise.resolve(),
          closed: lifetime.signal,
          close: () => lifetime.abort(),
          accept: async () => undefined,
          answer: offer,
          request: async () => new Response(),
        };
      },
    });
    const pair = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "r".repeat(32),
    });
    await connector.confirmPairing(pair.sas);
    const pending = connector.configureTransports({ lanDirectEnabled: false, webRtcEnabled: true });
    await entered.promise;
    await connector.configureTransports({ lanDirectEnabled: false, webRtcEnabled: false });
    exit.resolve();
    await pending;
    expect(offer).not.toHaveBeenCalled();
    expect(lifetime.signal.aborted).toBe(true);
    expect(connector.getSnapshot()).toMatchObject({
      phase: "connected",
      transportMode: "relay",
      webRtcEnabled: false,
    });
    connector.destroy();
  });

  it("keeps one stable connectionId across pairing and treats 401 relay outages as reconnecting instead of revoked", async () => {
    const host = await createMockHost();
    const seenIds = new Set<string>();
    const events: Array<RelayClientEvent> = [];
    const connector = new RelayClientConnector({
      fetchImpl: host.fetchImpl,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "state") seenIds.add(event.snapshot.connectionId);
      },
    });

    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "route-token-0123456789abcdefghijklmnopqrstuvwxyz",
      hostLabel: "Test Host",
    });
    const confirmed = await connector.confirmPairing(begin.sas);
    expect(confirmed.connectionId).toBe(begin.connectionId);
    expect([...seenIds]).toEqual([begin.connectionId]);

    // Simulate CF relay returning 401 while host socket is offline/draining.
    host.setForceExchangeStatus(401);
    const reconnecting = await connector.reconnect();
    expect(reconnecting.phase).toBe("reconnecting");
    expect(reconnecting.phase).not.toBe("revoked");

    // An approval may appear during the outage without advancing the thread sequence.
    host.setForceExchangeStatus(null);
    host.setApprovalVersion(1);
    const recovered = await connector.reconnect();
    expect(recovered.phase).toBe("connected");
    expect(recovered.pendingHostApprovalCount).toBe(1);
    connector.destroy();
  });

  it("stops scheduled retries when the user disconnects and keeps invalid writes out of the queue", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(EPOCH);
    const host = await createMockHost();
    const fetchImpl = vi.fn(host.fetchImpl);
    const connector = new RelayClientConnector({ fetchImpl });
    try {
      const begin = await connector.beginPairing({
        endpointOrigin: "https://relay.example.com",
        invite: host.invite,
        routeToken: "r".repeat(32),
      });
      await connector.confirmPairing(begin.sas);
      host.setForceExchangeStatus(503);
      for (const commandId of ["", "  ", "invalid"]) {
        await expect(connector.createThread("p", { commandId })).rejects.toThrow(
          "Invalid command ID",
        );
      }
      expect(connector.getSnapshot().outboxCount).toBe(0);
      expect((await connector.reconnect()).phase).toBe("reconnecting");
      const before = fetchImpl.mock.calls.length;
      connector.disconnect();
      host.setForceExchangeStatus(null);
      await vi.advanceTimersByTimeAsync(120000);
      expect(connector.getSnapshot().phase).toBe("disconnected");
      expect(fetchImpl.mock.calls).toHaveLength(before);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      connector.destroy();
    }
  });

  it("discards late heartbeat completions after disconnect()", async () => {
    const host = await createMockHost();
    const connector = new RelayClientConnector({ fetchImpl: host.fetchImpl });
    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "route-token-0123456789abcdefghijklmnopqrstuvwxyz",
    });
    await connector.confirmPairing(begin.sas);

    let releaseGate!: () => void;
    host.setExchangeDelayGate(
      new Promise<void>((resolve) => {
        releaseGate = resolve;
      }),
    );

    const pendingHb = connector.heartbeat().catch(() => "aborted");
    connector.disconnect();
    releaseGate();
    expect(await pendingHb).toBe("aborted");
    expect(connector.getSnapshot().phase).toBe("disconnected");
    connector.destroy();
  });

  it("returns queued status on transient write errors and isolates permanent 403 items during outbox replay", async () => {
    const host = await createMockHost();
    const connector = new RelayClientConnector({ fetchImpl: host.fetchImpl });
    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "route-token-0123456789abcdefghijklmnopqrstuvwxyz",
    });
    await connector.confirmPairing(begin.sas);

    // Transient 503 queues both createThread and sendMessage with explicit queued flag and preserved commandId.
    host.setForceExchangeStatus(503);
    const createCommandId = crypto.randomUUID();
    const queuedCreate = await connector.createThread("p1", {
      title: "Offline Thread",
      commandId: createCommandId,
    });
    expect(queuedCreate.queued).toBe(true);
    expect(queuedCreate.commandId).toBe(createCommandId);
    expect(queuedCreate.threadId).toBe(`remote-${createCommandId}`);

    const msgCommandId = crypto.randomUUID();
    const queuedMsg = await connector.sendMessage(queuedCreate.threadId, "Hello!", msgCommandId);
    expect(queuedMsg.queued).toBe(true);
    expect(queuedMsg.commandId).toBe(msgCommandId);
    expect(connector.getSnapshot().outboxCount).toBe(2);

    // On reconnect, first queued op permanently fails with 403, yet the second op MUST still flush!
    host.setForceExchangeStatus(null);
    host.setFailOpStatus({ "thread.create": 403 });
    const recovered = await connector.reconnect();
    expect(recovered.phase).toBe("connected");
    expect(recovered.outboxCount).toBe(0);
    expect(
      host.receivedOps.some(
        (entry) => entry.op === "message.send" && entry.params.commandId === msgCommandId,
      ),
    ).toBe(true);
    connector.destroy();
  });

  it("keeps an unacknowledged command when a reconnect interrupts outbox replay", async () => {
    const host = await createMockHost();
    const replayStarted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const commandId = crypto.randomUUID();
    const connector = new RelayClientConnector({
      fetchImpl: async (...args) => {
        const response = await host.fetchImpl(...args);
        if (response.ok && host.receivedOps.at(-1)?.params.commandId === commandId) {
          replayStarted.resolve();
          await release.promise;
        }
        return response;
      },
    });
    try {
      const pair = await connector.beginPairing({
        endpointOrigin: "https://relay.example.com",
        invite: host.invite,
        routeToken: "r".repeat(32),
      });
      await connector.confirmPairing(pair.sas);
      host.setForceExchangeStatus(503);
      expect((await connector.sendMessage("t1", "Resume me", commandId)).queued).toBe(true);
      host.setForceExchangeStatus(null);
      const replay = connector.reconnect();
      await replayStarted.promise;
      connector.disconnect();
      release.resolve();
      await replay;
      expect(connector.getSnapshot()).toMatchObject({
        phase: "disconnected",
        outboxCount: 1,
        lastError: null,
      });
      expect((await connector.reconnect()).outboxCount).toBe(0);
      expect(
        host.receivedOps
          .filter((item) => item.op === "message.send")
          .map((item) => item.params.commandId),
      ).toEqual([commandId, commandId]);
    } finally {
      release.resolve();
      connector.destroy();
    }
  });

  it("switches to LAN direct after E2EE+PoP probe, falls back to Relay on outage preserving outbox, and clears state on disable", async () => {
    const [hostExchange, hostIdentity] = await Promise.all([exchangeKeys(), identityKeys()]);
    const signingKeySpki = await publicKey(hostIdentity.publicKey);
    const expectedFp = `sha256:${base64url(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signingKeySpki)),
    )}`;
    const invite: RemoteInvite = {
      code: "fedcba9876543210fedcba9876543210",
      hostKey: await publicKey(hostExchange.publicKey),
      signingKey: signingKeySpki,
      expiresAt: EPOCH + 60_000,
    };
    let paired: Awaited<ReturnType<typeof receivePair>> | null = null;
    let lanBroken = false;
    const calledOrigins: Array<{ origin: string; op: string; authHeader: string | null }> = [];
    const lanNonce = "lan-nonce-123456";

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      if (url.origin === "http://192.168.1.90:3773" && lanBroken) {
        throw new Error("LAN unreachable");
      }
      const rawBody =
        typeof init?.body === "string"
          ? new TextEncoder().encode(init.body)
          : init?.body instanceof Uint8Array
            ? init.body
            : new Uint8Array();
      const { wire, compact } = decodeRemoteBody(rawBody);
      const candidate = wire as Partial<PairHello>;
      if (candidate.kind === "hello") {
        paired = await receivePair(invite, wire as PairHello, hostExchange.privateKey);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (!paired) return new Response(null, { status: 401 });
      const reqWire = wire as RemoteRequest;
      const req = await openRequest(paired.session, reqWire);
      const headers = new Headers(init?.headers);
      calledOrigins.push({
        origin: url.origin,
        op: req.op,
        authHeader: headers.get("Authorization"),
      });

      let result: unknown = { ok: true };
      if (req.op === "hb") result = { seq: 1 };
      else if (req.op === "host.info")
        result = { environmentId: "env-lan", label: "LAN Host", access: "chat" };
      else if (req.op === "sync.shell") result = { seq: 1, projects: [], threads: [] };
      else if (req.op === "sync.thread")
        result = { seq: 1, running: false, historyCursor: null, messages: [], cards: [] };
      else if (req.op === "message.send") result = { seq: 2 };
      else if (req.op === "lan.candidates") {
        result = {
          enabled: true,
          hostId: "env-lan",
          windowSeconds: 60,
          issuedAt: EPOCH,
          expiresAt: EPOCH + 60_000,
          nonce: lanNonce,
          fingerprint: expectedFp,
          candidates: [
            {
              hostId: "env-lan",
              family: "ipv4",
              address: "192.168.1.90",
              port: 3773,
              scheme: "http",
              fingerprint: expectedFp,
              nonce: lanNonce,
              expiresAt: EPOCH + 60_000,
            },
          ],
        };
      } else if (req.op === "lan.probe") {
        result = {
          ok: true,
          hostId: "env-lan",
          fingerprint: expectedFp,
          nonce: lanNonce,
          echoedAt: EPOCH,
        };
      }
      const sealed = await sealReply(paired.session, reqWire, result);
      return compact
        ? new Response(encodeRemoteReply(sealed), { status: 200 })
        : new Response(JSON.stringify(sealed), { status: 200 });
    };

    const connector = new RelayClientConnector({ fetchImpl, lanProbeTimeoutMs: 500 });
    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite,
      routeToken: "route-token-0123456789abcdefghijklmnopqrstuvwxyz",
    });
    await connector.confirmPairing(begin.sas);
    expect(connector.getSnapshot().transportMode).toBe("relay");

    const directSnap = await connector.configureLanDirect(true);
    expect(directSnap.transportMode).toBe("lan-direct");
    expect(directSnap.activeOrigin).toBe("http://192.168.1.90:3773");

    // Verify LAN calls do not leak Relay routeToken header.
    const lanProbeCall = calledOrigins.find((c) => c.op === "lan.probe");
    expect(lanProbeCall?.origin).toBe("http://192.168.1.90:3773");
    expect(lanProbeCall?.authHeader).toBeNull();

    // Break LAN -> sendMessage MUST seamlessly fall back to Relay with zero lost message.
    lanBroken = true;
    const msgId = crypto.randomUUID();
    const sent = await connector.sendMessage("thread-1", "Failover message", msgId);
    expect(sent.queued).toBe(false);
    expect(connector.getSnapshot().transportMode).toBe("relay");
    expect(connector.getSnapshot().lanDirectFallbackReason).toContain("Direct LAN unavailable");
    expect(
      calledOrigins.some(
        (c) => c.origin === "https://relay.example.com" && c.op === "message.send",
      ),
    ).toBe(true);

    // Re-enable LAN when available, then explicitly disable -> must clear direct state immediately.
    lanBroken = false;
    expect((await connector.configureLanDirect(true)).transportMode).toBe("lan-direct");
    lanBroken = true;
    await expect(connector.call("rpc.http", { method: "POST" })).rejects.toThrow("LAN unreachable");
    expect(calledOrigins.some((c) => c.op === "rpc.http")).toBe(false);
    expect(connector.getSnapshot().transportMode).toBe("relay");
    lanBroken = false;
    expect((await connector.configureLanDirect(true)).transportMode).toBe("lan-direct");
    lanBroken = true;
    await expect(
      connector.call("thread.create", { projectId: "p", commandId: "" }),
    ).rejects.toThrow("LAN unreachable");
    expect(calledOrigins.some((c) => c.op === "thread.create")).toBe(false);
    expect(connector.getSnapshot().transportMode).toBe("relay");
    lanBroken = false;
    expect((await connector.configureLanDirect(true)).transportMode).toBe("lan-direct");
    const disabledSnap = await connector.configureLanDirect(false);
    expect(disabledSnap.transportMode).toBe("relay");
    expect(disabledSnap.lanDirectEnabled).toBe(false);
    expect(disabledSnap.activeOrigin).toBe("https://relay.example.com");
    connector.destroy();
  });

  it("upgrades to public-only WebRTC before initial shell sync and outbox replay, and falls back to Relay when WebRTC fails", async () => {
    const host = await createMockHost(true);
    const peerCalls: Array<{ options: RtcPeerOptions | undefined; ops: Array<string> }> = [];
    const createdPeers: Array<{ closed: AbortController }> = [];
    let failRtc = false;

    const createPeer = async (_host?: unknown, options?: RtcPeerOptions): Promise<RtcPeer> => {
      if (failRtc) throw new Error("ICE failed");
      const closed = new AbortController();
      const record = { options, ops: [] as Array<string> };
      peerCalls.push(record);
      createdPeers.push({ closed });
      return {
        closed: closed.signal,
        open: Promise.resolve(),
        offer: async () => "mock-offer-sdp",
        answer: async () => "mock-answer-sdp",
        accept: async () => undefined,
        request: async (_route, wire) => {
          const response = await host.fetchImpl("https://relay.example.com/v1/remote/exchange", {
            method: "POST",
            body: encodeRemoteRequest(wire as RemoteRequest),
          });
          // Track which op travelled over the direct peer instead of Relay.
          const last = host.receivedOps.at(-1);
          if (last) record.ops.push(last.op);
          return response;
        },
        close: () => closed.abort(),
      };
    };

    const relayOps: Array<string> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const before = host.receivedOps.length;
      const response = await host.fetchImpl(input, init);
      const after = host.receivedOps.at(-1);
      if (host.receivedOps.length > before && after) {
        relayOps.push(after.op);
      }
      return response;
    };

    const connector = new RelayClientConnector({
      fetchImpl,
      lanDirectEnabled: false,
      webRtcEnabled: true,
      createPeer,
    });
    const begin = await connector.beginPairing({
      endpointOrigin: "https://relay.example.com",
      invite: host.invite,
      routeToken: "r".repeat(32),
    });
    const confirmed = await connector.confirmPairing(begin.sas);
    expect(confirmed.transportMode).toBe("webrtc");
    expect(confirmed.projectCount).toBe(1);
    expect(peerCalls[0]?.options).toEqual({ allowPrivatePeers: false });
    expect(peerCalls[0]?.ops).toContain("sync.shell");
    expect(relayOps.filter((op) => op === "sync.shell")).toHaveLength(0);
    expect(relayOps.filter((op) => op === "host.info")).toHaveLength(1);

    // Toggling LAN direct true -> false while WebRTC is active must renegotiate a public-only peer.
    await connector.configureTransports({ lanDirectEnabled: true, webRtcEnabled: true });
    createdPeers[0]?.closed.abort();
    await connector.configureTransports({ lanDirectEnabled: true, webRtcEnabled: true });
    expect(peerCalls.at(-1)?.options).toEqual({ allowPrivatePeers: true });
    const lanAllowedPeer = createdPeers.at(-1)!;
    await connector.configureTransports({ lanDirectEnabled: false, webRtcEnabled: true });
    expect(lanAllowedPeer.closed.signal.aborted).toBe(true);
    expect(peerCalls.at(-1)?.options).toEqual({ allowPrivatePeers: false });

    // On reconnect with a queued write, direct WebRTC upgrades first so sync.shell & message.send bypass Relay.
    const relayOpsBeforeReconnect = relayOps.length;
    host.setForceExchangeStatus(503);
    const cmdId = crypto.randomUUID();
    const queued = await connector.sendMessage("thread-1", "Queued over WebRTC", cmdId);
    expect(queued.queued).toBe(true);
    host.setForceExchangeStatus(null);
    const reconnected = await connector.reconnect();
    expect(reconnected.transportMode).toBe("webrtc");
    expect(reconnected.outboxCount).toBe(0);
    expect(peerCalls.at(-1)?.ops).toContain("sync.shell");
    expect(peerCalls.at(-1)?.ops).toContain("message.send");
    const relayOpsAfterReconnect = relayOps.slice(relayOpsBeforeReconnect);
    expect(relayOpsAfterReconnect).not.toContain("sync.shell");
    expect(relayOpsAfterReconnect).not.toContain("message.send");

    // When WebRTC fails on initial connect, reconnect falls back cleanly to Relay for sync.shell.
    failRtc = true;
    const fallbackSnap = await connector.reconnect();
    expect(fallbackSnap.phase).toBe("connected");
    expect(fallbackSnap.transportMode).toBe("relay");
    expect(relayOps.at(-1)).toBe("sync.shell");
    connector.destroy();
  });
});

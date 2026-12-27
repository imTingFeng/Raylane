import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import { RelayClientConnector } from "@raylane/surface-bridge/client";
import { base64url, sealRequest } from "@raylane/surface-bridge/remote";
import { createNodeRtcPeer } from "@raylane/surface-bridge/rtc-node";
import { decodeRemoteBody, encodeRemoteReply } from "@raylane/surface-bridge/transport";
import { RemoteGateway } from "../src/index.ts";

const key = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const loopback = "127.0.0.1";
const listen = async (server) => {
  server.listen(0, loopback);
  await NodeEvents.once(server, "listening");
  return server.address().port;
};
const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "raylane-transports-"));
const online = process.argv.includes("--configured-relay");
const iceOptions = process.argv.includes("--network-ice") ? {} : { loopbackOnly: true };
const hostToken = online ? process.env.RAYLANE_RELAY_HOST_TOKEN : key();
const routeToken = key();
let relay;
let exited;
let endpointOrigin;
let lanUp = true;
let webRtcEnabled = true;
let directCalls = 0;
let relayCalls = 0;
let stallRelay = false;
let timedOut = 0;
let activePeer;
let hostPeer;
let interruptWrite = false;
const cursors = [];
let latest = 1;
let emitNext;
const accepted = new Set();
const attempts = [];
const events = new NodeEvents.EventEmitter();
const until = async (name, predicate) => {
  const signal = AbortSignal.timeout(40_000);
  while (!predicate()) await NodeEvents.once(events, name, { signal });
};

const direct = NodeHttp.createServer(async (req, res) => {
  try {
    NodeAssert.equal(req.headers.authorization, undefined);
    if (!lanUp || req.url !== "/v1/remote/exchange") {
      res.writeHead(503).end();
      return;
    }
    directCalls++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { wire } = decodeRemoteBody(Buffer.concat(chunks));
    const reply = await gateway.handle(wire, "lan");
    res.end(encodeRemoteReply(reply));
  } catch (error) {
    res.writeHead(error.status ?? 500).end();
  }
});
const port = await listen(direct);
const gateway = new RemoteGateway({
  audit: async () => {},
  hostInfo: async () => ({ environmentId: "fixture", label: "Transport fixture" }),
  lanDirect: {
    isEnabled: () => lanUp,
    listEndpoints: async () => [{ address: loopback, port, scheme: "http" }],
  },
  webRtc: {
    isEnabled: () => webRtcEnabled,
    createPeer: async (adapter) => {
      hostPeer = await createNodeRtcPeer(adapter, iceOptions);
      return hostPeer;
    },
  },
  dispatch: async (op, params) => {
    if (op === "hb") return { seq: 1 };
    if (op === "sync.shell") return { seq: 1, projects: [], threads: [] };
    if (op === "sync.thread") return { seq: latest, running: true, messages: [] };
    if (op === "message.send") {
      attempts.push(params.commandId);
      accepted.add(params.commandId);
      if (interruptWrite) {
        interruptWrite = false;
        webRtcEnabled = false;
        activePeer.close();
      }
      return { seq: 1, commandId: params.commandId, queued: false };
    }
    if (op === "project.detail") return { text: params.text };
    throw new Error("Unexpected operation " + op);
  },
  stream: async function* (params, { signal }) {
    cursors.push(params.afterSequence);
    const next = Promise.withResolvers();
    signal.addEventListener("abort", () => next.resolve(), { once: true });
    emitNext = () => next.resolve(++latest);
    if (cursors.length > 1) latest++;
    yield { seq: latest };
    const seq = await next.promise;
    if (signal.aborted) return;
    yield { seq };
    if (!signal.aborted) await NodeEvents.once(signal, "abort");
  },
});
let streamSeq = 0;
const client = new RelayClientConnector({
  heartbeatIntervalMs: 3000,
  standbyIntervalMs: 1500,
  lanProbeTimeoutMs: 500,
  createPeer: async () => {
    activePeer = await createNodeRtcPeer(undefined, iceOptions);
    return activePeer;
  },
  onEvent: (event) => {
    if (event.type === "stream-event") streamSeq = event.event.seq;
    events.emit("update");
  },
  fetchImpl: async (url, init) => {
    if (new URL(url).origin === endpointOrigin) {
      relayCalls++;
      if (stallRelay) {
        init.signal.throwIfAborted();
        await NodeEvents.once(init.signal, "abort");
        if (init.signal.reason?.name === "TimeoutError") timedOut++;
        init.signal.throwIfAborted();
      }
    }
    return fetch(url, init);
  },
});
const mode = () => client.getSnapshot().transportMode;
const waitFor = (check) => until("update", () => check(client.getSnapshot()));
const startTunnel = () =>
  gateway.startRelay({
    url: endpointOrigin.replace(/^http/u, "ws"),
    hostToken,
    routeToken,
    authorizeEgress: async (href) =>
      NodeAssert.equal(new URL(href).origin, endpointOrigin.replace(/^http/u, "ws")),
  });
try {
  if (online) {
    const remote = new URL(process.env.RAYLANE_REMOTE_RELAY_URL);
    NodeAssert.equal(remote.protocol, "wss:");
    NodeAssert.ok(
      hostToken && !remote.username && !remote.password && !remote.hash && !remote.search,
    );
    endpointOrigin = remote.origin.replace(/^wss/u, "https");
  } else {
    const binary = NodePath.join(directory, "relay.exe");
    NodeChildProcess.execFileSync("go", ["build", "-o", binary, "."], {
      cwd: NodeURL.fileURLToPath(new URL("../../../infra/raylane-relay/", import.meta.url)),
      windowsHide: true,
    });
    const temp = NodeHttp.createServer();
    const relayPort = await listen(temp);
    temp.close();
    await NodeEvents.once(temp, "close");
    endpointOrigin = "http://" + loopback + ":" + relayPort;
    relay = NodeChildProcess.spawn(binary, ["--listen", loopback + ":" + relayPort], {
      windowsHide: true,
      env: { ...process.env, RAYLANE_RELAY_HOST_TOKEN: hostToken },
      stdio: "inherit",
    });
    exited = NodeEvents.once(relay, "exit");
    const ready = AbortSignal.timeout(10_000);
    while (!(await fetch(endpointOrigin + "/healthz", { signal: ready }).catch(() => null))?.ok) {
      await NodeTimersPromises.setTimeout(50, undefined, { signal: ready });
    }
  }
  gateway.enable();
  await startTunnel();
  const invite = await gateway.invite();
  await NodeAssert.rejects(
    client.beginPairing({ invite, endpointOrigin, routeToken: "" }),
    /Relay/u,
  );
  const paired = await client.beginPairing({ invite, endpointOrigin, routeToken });
  await gateway.confirm(paired.deviceId, paired.sas, "full");
  await client.confirmPairing(paired.sas);
  NodeAssert.equal(mode(), "relay");
  NodeAssert.equal(directCalls, 0);
  NodeAssert.equal(activePeer, undefined);
  console.log("PASS Relay-only pairing and SAS verification");

  await client.configureTransports({ lanDirectEnabled: true, webRtcEnabled: true });
  NodeAssert.equal(mode(), "lan-direct");
  NodeAssert.equal(activePeer, undefined);
  const before = directCalls;
  NodeAssert.equal((await client.heartbeat()).seq, 1);
  NodeAssert.equal(directCalls, before + 1);
  console.log("PASS private HTTP path preferred, no Relay token on LAN");

  lanUp = false;
  NodeAssert.equal((await client.heartbeat()).seq, 1);
  await waitFor((s) => s.transportMode === "webrtc");
  const directBefore = directCalls;
  const canary = "synthetic".repeat(30000);
  const payload = await client.call("project.detail", { text: canary });
  NodeAssert.equal(payload.text, canary);
  NodeAssert.equal(directCalls, directBefore);
  await client.openThreadStream("thread");
  await waitFor(() => streamSeq === 1);
  console.log("PASS real WebRTC data channel, 270 kB each way and encrypted event stream");

  const currentPeer = activePeer;
  stallRelay = true;
  await waitFor((s) => s.relayReachable === false);
  NodeAssert.equal(timedOut, 1);
  NodeAssert.equal(mode(), "webrtc");
  NodeAssert.equal((await client.heartbeat()).seq, 1);
  NodeAssert.equal(client.getSnapshot().streamingThreadId, "thread");
  stallRelay = false;
  await waitFor((s) => s.relayReachable === true);
  NodeAssert.equal(activePeer, currentPeer);
  NodeAssert.deepEqual(cursors, [0]);
  console.log("PASS stalled Relay heartbeat expired without disturbing WebRTC or its live stream");

  gateway.stopRelay();
  await waitFor((s) => s.relayReachable === false);
  NodeAssert.equal(mode(), "webrtc");
  NodeAssert.equal((await client.heartbeat()).seq, 1);
  NodeAssert.equal((await client.call("project.detail", { text: "offline" })).text, "offline");
  emitNext();
  await waitFor(() => streamSeq === 2 && client.getCachedThread("thread")?.seq === 2);
  NodeAssert.deepEqual(cursors, [0]);
  await gateway.setAccess(paired.deviceId, "read");
  await NodeAssert.rejects(client.call("message.send", { commandId: crypto.randomUUID() }), {
    status: 403,
  });
  NodeAssert.equal(attempts.length, 0);
  await gateway.setAccess(paired.deviceId, "full");
  NodeAssert.equal(client.getSnapshot().streamingThreadId, "thread");
  console.log("PASS direct RPC, live stream and permissions survive standby outage");
  await startTunnel();
  await waitFor((s) => s.relayReachable === true);
  NodeAssert.equal(mode(), "webrtc");
  console.log("PASS standby reconnected without replacing direct transport");

  const invalidFrame = await sealRequest(paired.session, "hb", {});
  invalidFrame.deviceId = crypto.randomUUID();
  const rejected = await activePeer.request("exchange", invalidFrame, AbortSignal.timeout(5000));
  NodeAssert.equal(rejected.status, 403);
  const commandId = crypto.randomUUID();
  interruptWrite = true;
  const count = relayCalls;
  const sent = await client.sendMessage("thread", "synthetic", commandId);
  NodeAssert.equal(sent.queued, false);
  NodeAssert.equal(mode(), "relay");
  NodeAssert.ok(relayCalls > count);
  NodeAssert.deepEqual(attempts, [commandId, commandId]);
  NodeAssert.equal(accepted.size, 1);
  await waitFor(() => streamSeq === 3);
  NodeAssert.deepEqual(cursors, [0, 2]);
  client.stopThreadStream();
  console.log(
    "PASS interrupted WebRTC stream resumed over Relay at the last synchronized sequence",
  );
  console.log(
    "PASS foreign device rejected and mid-write failure retried with identical command ID via Relay",
  );

  webRtcEnabled = true;
  await waitFor((s) => s.transportMode === "webrtc");
  lanUp = true;
  await waitFor((s) => s.transportMode === "lan-direct");
  NodeAssert.ok(activePeer.closed.aborted);
  await client.configureTransports({ lanDirectEnabled: false, webRtcEnabled: false });
  NodeAssert.equal(mode(), "relay");
  gateway.stopRelay();
  await waitFor((s) => s.phase === "reconnecting" && s.reconnectAttempt >= 3);
  await startTunnel();
  await waitFor((s) => s.phase === "connected");
  NodeAssert.equal(client.getSnapshot().deviceId, paired.deviceId);
  NodeAssert.equal(mode(), "relay");
  NodeAssert.equal((await client.heartbeat()).seq, 1);
  console.log(
    "PASS three failed attempts on the only route followed by automatic recovery without pairing again",
  );
  await client.configureTransports({ lanDirectEnabled: false, webRtcEnabled: true });
  NodeAssert.equal(mode(), "webrtc");
  const firstHostPeer = hostPeer;
  const other = new RelayClientConnector({
    createPeer: () => createNodeRtcPeer(undefined, iceOptions),
  });
  try {
    const second = await other.beginPairing({
      invite: await gateway.invite(),
      endpointOrigin,
      routeToken,
    });
    await gateway.confirm(second.deviceId, second.sas, "read");
    await other.confirmPairing(second.sas);
    await other.configureTransports({ lanDirectEnabled: false, webRtcEnabled: true });
    NodeAssert.equal(other.getSnapshot().transportMode, "webrtc");
    const wrongChannel = await activePeer.request(
      "exchange",
      await sealRequest(second.session, "hb", {}),
      AbortSignal.timeout(5000),
    );
    NodeAssert.equal(wrongChannel.status, 403);
    await gateway.kick(paired.deviceId);
    NodeAssert.ok(firstHostPeer.closed.aborted);
    await NodeAssert.rejects(client.heartbeat());
    NodeAssert.equal((await other.heartbeat()).seq, 1);
    NodeAssert.equal(other.getSnapshot().transportMode, "webrtc");
    NodeAssert.ok(!hostPeer.closed.aborted);
    gateway.closeWebRtc();
    NodeAssert.ok(hostPeer.closed.aborted);
    console.log(
      "PASS automatic WebRTC and LAN recovery, opt out, revocation and two-device isolation",
    );
  } finally {
    other.destroy();
  }
} finally {
  client.destroy();
  await gateway.shutdown();
  direct.closeAllConnections();
  direct.close();
  if (relay && relay.exitCode === null) relay.kill();
  if (exited) await exited;
  await NodeFSP.rm(directory, { recursive: true, force: true, maxRetries: 10 });
}

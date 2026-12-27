// @effect-diagnostics nodeBuiltinImport:off -- Verify yamux RST cancellation over a real loopback WebSocket.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { WebSocketServer, type WebSocket } from "ws";
import { beginPair, sealRequest } from "@raylane/surface-bridge/remote";
import { createDefaultDiagnosticProbe } from "./diagnostics.ts";
import { RemoteGateway } from "./index.ts";
import { resolveHttpsProxyForTarget } from "./proxy.ts";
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

  it("enforces NO_PROXY, loopback, and private-LAN exclusions when resolving HTTPS_PROXY", () => {
    const env = {
      HTTPS_PROXY: "http://127.0.0.1:7890",
      NO_PROXY: "localhost,127.0.0.1,::1,.corp.example,skip.example:8443",
    };
    expect(resolveHttpsProxyForTarget(new URL("wss://relay.didyou.eat"), env)?.href).toBe(
      "http://127.0.0.1:7890/",
    );
    expect(resolveHttpsProxyForTarget(new URL("ws://127.0.0.1:9000"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("https://localhost:3000"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("https://192.168.1.8:8443"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("https://10.27.16.155:443"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("https://100.100.1.2:443"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("wss://api.corp.example"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("wss://skip.example:8443"), env)).toBeNull();
    expect(resolveHttpsProxyForTarget(new URL("wss://skip.example:443"), env)?.href).toBe(
      "http://127.0.0.1:7890/",
    );
  });

  it("tunnels wss relay connections and https diagnostics through HTTPS_PROXY CONNECT with strict TLS verification", async () => {
    const { keyPem, certPem } = generateSelfSignedSanCert("relay.example.test");
    const prevHttpsProxy = process.env.HTTPS_PROXY;
    const prevNoProxy = process.env.NO_PROXY;

    const tlsServer = NodeHttps.createServer({ key: keyPem, cert: certPem }, (req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Raylane-Relay-Impl": "go",
        });
        res.end("ok");
        return;
      }
      res.writeHead(404);
      res.end();
    });
    wss = new WebSocketServer({
      server: tlsServer,
      verifyClient(info, done) {
        expect(info.req.headers.host).toBe("relay.example.test");
        expect(info.req.url).toBe("/v1/host/connect");
        done(true);
      },
    });
    tlsServer.listen(0, "127.0.0.1");
    await NodeEvents.EventEmitter.once(tlsServer, "listening");
    const tlsAddr = tlsServer.address();
    if (!tlsAddr || typeof tlsAddr === "string") throw new Error("Expected TLS TCP address");

    const connectTargets: string[] = [];
    const proxyAuthHeaders: string[] = [];
    let failFirstConnectWith502 = true;
    const openProxySockets = new Set<NodeNet.Socket>();
    const proxyServer = NodeHttp.createServer();
    proxyServer.on("connection", (sock) => {
      openProxySockets.add(sock);
      sock.on("close", () => openProxySockets.delete(sock));
    });
    proxyServer.on("connect", (req, clientSocket, head) => {
      connectTargets.push(req.url ?? "");
      proxyAuthHeaders.push(String(req.headers["proxy-authorization"] ?? ""));
      if (failFirstConnectWith502) {
        failFirstConnectWith502 = false;
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        return;
      }
      const upstream = NodeNet.connect(tlsAddr.port, "127.0.0.1", () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      openProxySockets.add(upstream);
      upstream.on("close", () => {
        openProxySockets.delete(upstream);
        clientSocket.destroy();
      });
      clientSocket.on("close", () => upstream.destroy());
      upstream.on("error", () => clientSocket.destroy());
      clientSocket.on("error", () => upstream.destroy());
    });
    proxyServer.listen(0, "127.0.0.1");
    await NodeEvents.EventEmitter.once(proxyServer, "listening");
    const proxyAddr = proxyServer.address();
    if (!proxyAddr || typeof proxyAddr === "string") throw new Error("Expected proxy TCP address");

    try {
      process.env.HTTPS_PROXY = `http://proxyuser:proxypass@127.0.0.1:${proxyAddr.port}`;
      process.env.NO_PROXY = "localhost,127.0.0.1,::1";

      const gateway = new RemoteGateway({ audit: async () => {}, dispatch: async () => ({}) });
      controller = new AbortController();
      const states: string[] = [];
      const connected = Promise.withResolvers<void>();
      await connectRelay(
        {
          url: "wss://relay.example.test",
          hostToken: NodeCrypto.randomBytes(32).toString("base64url"),
          routeToken: NodeCrypto.randomBytes(32).toString("base64url"),
          ca: certPem,
          retryInitialConnect: "network",
          authorizeEgress: async () => {},
          onStateChange: ({ state }) => {
            states.push(state);
            if (state === "connected") connected.resolve();
          },
        },
        gateway,
        controller.signal,
      );
      await connected.promise;
      expect(states).toEqual(["connecting", "reconnecting", "connected"]);
      expect(connectTargets).toEqual(["relay.example.test:443", "relay.example.test:443"]);
      expect(proxyAuthHeaders[0]).toBe(
        `Basic ${Buffer.from("proxyuser:proxypass", "utf8").toString("base64")}`,
      );

      const trustedProbe = createDefaultDiagnosticProbe(undefined, { ca: certPem });
      const healthRes = await trustedProbe({
        url: "https://relay.example.test/healthz",
        method: "GET",
        timeoutMs: 3_000,
        channel: "go-relay",
      });
      expect(connectTargets.length).toBe(3);
      expect(connectTargets[2]).toBe("relay.example.test:443");
      expect(healthRes.ok).toBe(true);
      expect(healthRes.status).toBe(200);
      expect(healthRes.bodyText).toBe("ok");

      const untrustedProbe = createDefaultDiagnosticProbe();
      const untrustedRes = await untrustedProbe({
        url: "https://relay.example.test/healthz",
        method: "GET",
        timeoutMs: 3_000,
        channel: "go-relay",
      });
      expect(connectTargets.length).toBe(4);
      expect(untrustedRes.ok).toBe(false);
    } finally {
      if (prevHttpsProxy === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = prevHttpsProxy;
      if (prevNoProxy === undefined) delete process.env.NO_PROXY;
      else process.env.NO_PROXY = prevNoProxy;
      controller?.abort();
      controller = null;
      for (const sock of openProxySockets) {
        sock.destroy();
      }
      tlsServer.closeAllConnections();
      proxyServer.closeAllConnections();
      await new Promise<void>((resolve) => wss?.close(() => resolve()));
      wss = null;
      await new Promise<void>((resolve) => tlsServer.close(() => resolve()));
      await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    }
  });
});

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSeq(...items: ReadonlyArray<Buffer>): Buffer {
  return derWrap(0x30, Buffer.concat(items));
}

function derSet(...items: ReadonlyArray<Buffer>): Buffer {
  return derWrap(0x31, Buffer.concat(items));
}

function derOid(oid: ReadonlyArray<number>): Buffer {
  const bytes = [40 * oid[0]! + oid[1]!];
  for (let i = 2; i < oid.length; i++) {
    let val = oid[i]!;
    const sub = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      sub.unshift(0x80 | (val & 0x7f));
      val >>= 7;
    }
    bytes.push(...sub);
  }
  return derWrap(0x06, Buffer.from(bytes));
}

function derGeneralizedTime(asciiTime: string): Buffer {
  return derWrap(0x18, Buffer.from(asciiTime, "ascii"));
}

function generateSelfSignedSanCert(dnsName: string): {
  readonly keyPem: string;
  readonly certPem: string;
} {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const ecdsaWithSha256 = derSeq(derOid([1, 2, 840, 10045, 4, 3, 2]));
  const name = derSeq(
    derSet(derSeq(derOid([2, 5, 4, 3]), derWrap(0x0c, Buffer.from(dnsName, "utf8")))),
  );
  const validity = derSeq(
    derGeneralizedTime("20200101000000Z"),
    derGeneralizedTime("20500101000000Z"),
  );
  const sanValue = derSeq(derWrap(0x82, Buffer.from(dnsName, "ascii")));
  const extensions = derWrap(0xa3, derSeq(derSeq(derOid([2, 5, 29, 17]), derWrap(0x04, sanValue))));
  const serial = derWrap(0x02, Buffer.from([0x01, ...NodeCrypto.randomBytes(8)]));
  const tbs = derSeq(
    derWrap(0xa0, derWrap(0x02, Buffer.from([0x02]))),
    serial,
    ecdsaWithSha256,
    name,
    validity,
    name,
    spkiDer,
    extensions,
  );
  const signature = NodeCrypto.sign("sha256", tbs, privateKey);
  const certDer = derSeq(
    tbs,
    ecdsaWithSha256,
    derWrap(0x03, Buffer.concat([Buffer.from([0x00]), signature])),
  );
  const b64 = certDer
    .toString("base64")
    .replace(/(.{64})/gu, "$1\n")
    .trim();
  return {
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`,
  };
}

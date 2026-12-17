// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Bounded HTTP CONNECT tunnel helper for Node TLS and WebSocket clients behind HTTPS_PROXY.
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeTls from "node:tls";

function unbracketHostname(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function isLoopbackHostname(hostname: string): boolean {
  const bare = unbracketHostname(hostname).toLowerCase();
  return (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare === "::1" ||
    bare === "127.0.0.1" ||
    bare.startsWith("127.")
  );
}

function isDirectOnlyIpLiteral(rawIp: string): boolean {
  const lower = unbracketHostname(rawIp).toLowerCase();
  if (lower.startsWith("::ffff:")) {
    return isDirectOnlyIpLiteral(lower.slice("::ffff:".length));
  }
  const family = NodeNet.isIP(lower);
  if (family === 4) {
    const parts = lower.split(".").map((part) => Number.parseInt(part, 10));
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (family === 6) {
    if (lower === "::1" || lower === "::") return true;
    if (/^(fc|fd|ff)/u.test(lower)) return true;
    if (/^fe[89ab]/u.test(lower)) return true;
    return false;
  }
  return false;
}

function parseNoProxyHostAndPort(entry: string): {
  readonly hostPattern: string;
  readonly port: number | null;
} | null {
  if (entry.startsWith("[")) {
    const closeIdx = entry.indexOf("]");
    if (closeIdx === -1) return null;
    const host = entry.slice(1, closeIdx);
    const rest = entry.slice(closeIdx + 1);
    if (!rest) return { hostPattern: host, port: null };
    if (!rest.startsWith(":")) return null;
    const port = Number.parseInt(rest.slice(1), 10);
    return Number.isInteger(port) && port >= 1 && port <= 65535
      ? { hostPattern: host, port }
      : null;
  }
  const colonIdx = entry.lastIndexOf(":");
  if (colonIdx > 0 && entry.indexOf(":") === colonIdx) {
    const maybePort = entry.slice(colonIdx + 1);
    if (/^\d+$/u.test(maybePort)) {
      const port = Number.parseInt(maybePort, 10);
      if (port >= 1 && port <= 65535) {
        return { hostPattern: entry.slice(0, colonIdx), port };
      }
    }
  }
  return { hostPattern: entry, port: null };
}

export function isHostExcludedByNoProxy(
  hostname: string,
  port: number,
  noProxyRaw: string | undefined,
): boolean {
  if (!noProxyRaw) return false;
  const target = unbracketHostname(hostname).toLowerCase().replace(/\.$/u, "");
  if (!target) return false;
  for (const rawEntry of noProxyRaw.split(",")) {
    const entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    const parsed = parseNoProxyHostAndPort(entry);
    if (!parsed) continue;
    if (parsed.port !== null && parsed.port !== port) continue;
    const normalized = parsed.hostPattern
      .replace(/^\*\./u, "")
      .replace(/^\./u, "")
      .replace(/\.$/u, "");
    if (!normalized) continue;
    if (target === normalized || target.endsWith(`.${normalized}`)) return true;
  }
  return false;
}

export function resolveHttpsProxyForTarget(
  target: URL,
  env: Readonly<Record<string, string | undefined>> = process.env,
): URL | null {
  if (target.protocol !== "https:" && target.protocol !== "wss:") return null;
  const targetPort = target.port ? Number.parseInt(target.port, 10) : 443;
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) return null;
  if (isLoopbackHostname(target.hostname) || isDirectOnlyIpLiteral(target.hostname)) {
    return null;
  }
  if (isHostExcludedByNoProxy(target.hostname, targetPort, env.NO_PROXY ?? env.no_proxy)) {
    return null;
  }
  const raw = (env.HTTPS_PROXY ?? env.https_proxy)?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" || !parsed.hostname || parsed.search || parsed.hash) {
      return null;
    }
    if (parsed.port) {
      const proxyPort = Number.parseInt(parsed.port, 10);
      if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function openHttpConnectTunnel(input: {
  readonly proxy: URL;
  readonly targetHost: string;
  readonly targetPort: number;
  readonly timeoutMs: number;
  readonly lookup?: NodeNet.LookupFunction | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<NodeNet.Socket> {
  return new Promise<NodeNet.Socket>((resolve, reject) => {
    if (input.signal?.aborted) {
      reject(input.signal.reason instanceof Error ? input.signal.reason : new Error("Aborted"));
      return;
    }

    const proxyHost = unbracketHostname(input.proxy.hostname);
    const proxyPort = input.proxy.port ? Number.parseInt(input.proxy.port, 10) : 80;
    const bareTargetHost = unbracketHostname(input.targetHost);
    const targetAuthority =
      NodeNet.isIP(bareTargetHost) === 6
        ? `[${bareTargetHost}]:${input.targetPort}`
        : `${bareTargetHost}:${input.targetPort}`;

    const socket = NodeNet.connect({
      host: proxyHost,
      port: proxyPort,
      ...(!isLoopbackHostname(proxyHost) && input.lookup ? { lookup: input.lookup } : {}),
    });

    let settled = false;
    let responseBuffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      input.signal?.removeEventListener("abort", onAbort);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(error);
    };

    const onAbort = () => {
      fail(
        input.signal?.reason instanceof Error
          ? input.signal.reason
          : new Error("HTTPS proxy CONNECT aborted."),
      );
    };

    const timer = setTimeout(
      () => {
        fail(Object.assign(new Error("HTTPS proxy CONNECT timed out."), { code: "ETIMEDOUT" }));
      },
      Math.max(50, input.timeoutMs),
    );

    const onError = (error: Error) => fail(error);
    const onClose = () =>
      fail(
        Object.assign(new Error("HTTPS proxy closed before CONNECT tunnel was ready."), {
          code: "ECONNRESET",
        }),
      );

    const onData = (chunk: Buffer) => {
      responseBuffer = responseBuffer.length ? Buffer.concat([responseBuffer, chunk]) : chunk;
      const headerEnd = responseBuffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        if (responseBuffer.length > 8192) {
          fail(new Error("HTTPS proxy CONNECT response headers too large."));
        }
        return;
      }
      if (headerEnd > 8192) {
        fail(new Error("HTTPS proxy CONNECT response headers too large."));
        return;
      }

      const headerText = responseBuffer.toString("latin1", 0, headerEnd);
      const lineEnd = headerText.indexOf("\r\n");
      const statusLine = lineEnd === -1 ? headerText : headerText.slice(0, lineEnd);
      const statusMatch = /^HTTP\/1\.[01] (\d{3})\b/u.exec(statusLine);
      const statusCode = statusMatch ? Number.parseInt(statusMatch[1]!, 10) : 0;
      if (statusCode !== 200) {
        const refusal = new Error(
          `HTTPS proxy CONNECT refused (${statusLine.replace(/[\r\n]+/gu, " ").slice(0, 64)}).`,
        );
        if (statusCode === 502 || statusCode === 503 || statusCode === 504) {
          Object.assign(refusal, { code: "ECONNRESET" });
        }
        fail(refusal);
        return;
      }

      const leftover = responseBuffer.subarray(headerEnd + 4);
      settled = true;
      cleanup();
      if (leftover.length > 0) {
        socket.unshift(leftover);
      }
      resolve(socket);
    };

    input.signal?.addEventListener("abort", onAbort, { once: true });
    socket.once("error", onError);
    socket.once("close", onClose);
    socket.on("data", onData);
    socket.once("connect", () => {
      const headerLines = [
        `CONNECT ${targetAuthority} HTTP/1.1`,
        `Host: ${targetAuthority}`,
        "Proxy-Connection: Keep-Alive",
      ];
      if (input.proxy.username || input.proxy.password) {
        const credentials = Buffer.from(
          `${decodeURIComponent(input.proxy.username)}:${decodeURIComponent(input.proxy.password)}`,
          "utf8",
        ).toString("base64");
        headerLines.push(`Proxy-Authorization: Basic ${credentials}`);
      }
      socket.write(`${headerLines.join("\r\n")}\r\n\r\n`);
    });
  });
}

export function createTunneledTlsConnector(
  tunneledSocket: NodeNet.Socket,
  targetHost: string,
  extraOptions?: Pick<NodeTls.ConnectionOptions, "ALPNProtocols" | "ca">,
): NonNullable<NodeHttp.ClientRequestArgs["createConnection"]> {
  const bareHost = unbracketHostname(targetHost);
  let consumed = false;
  return (options) => {
    if (consumed) {
      throw new Error("HTTPS proxy tunnel socket was already consumed.");
    }
    consumed = true;
    const tlsInput = options as NodeTls.ConnectionOptions;
    const ca = extraOptions?.ca ?? tlsInput.ca;
    return NodeTls.connect({
      socket: tunneledSocket,
      rejectUnauthorized: tlsInput.rejectUnauthorized ?? true,
      ...(extraOptions?.ALPNProtocols !== undefined
        ? { ALPNProtocols: extraOptions.ALPNProtocols }
        : {}),
      ...(ca !== undefined ? { ca } : {}),
      ...(NodeNet.isIP(bareHost) === 0 ? { servername: bareHost } : {}),
    });
  };
}

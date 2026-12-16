// @effect-diagnostics nodeBuiltinImport:off -- Local EasyTier P2P mesh discovery reads local config metadata and probes loopback rpc_portal.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface EasyTierPortForwardRule {
  readonly proto: string;
  readonly bindAddr: string;
  readonly dstAddr: string;
}

export interface ParsedEasyTierConfig {
  readonly ipv4Address: string | null;
  readonly rpcPortalHost: string;
  readonly rpcPortalPort: number;
  readonly tcpWhitelist: ReadonlyArray<string> | null;
  readonly portForwards: ReadonlyArray<EasyTierPortForwardRule>;
}

const DEFAULT_RPC_PORTAL_PORT = 15888;
const LOOPBACK_PROBE_TIMEOUT_MS = 120;

function stripTomlComment(line: string): string {
  let inQuote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inQuote === '"') {
      escaped = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && inQuote === null) {
      inQuote = ch;
      continue;
    }
    if (ch === inQuote) {
      inQuote = null;
      continue;
    }
    if (ch === "#" && inQuote === null) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquoteTomlString(raw: string): string | null {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return null;
}

/** Parses only non-secret routing metadata (`ipv4`, `rpc_portal`, `tcp_whitelist`, `[[port_forward]]`) from an EasyTier TOML file. */
export function parseEasyTierConfigToml(content: string): ParsedEasyTierConfig {
  let section = "";
  let ipv4Address: string | null = null;
  let rpcPortalHost = "127.0.0.1";
  let rpcPortalPort = DEFAULT_RPC_PORTAL_PORT;
  let tcpWhitelist: string[] | null = null;
  const portForwards: Array<{ proto?: string; bindAddr?: string; dstAddr?: string }> = [];

  for (const rawLine of content.split(/\r?\n/u)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    if (line.startsWith("[[") && line.endsWith("]]")) {
      section = line.slice(2, -2).trim();
      if (section === "port_forward") {
        portForwards.push({});
      }
      continue;
    }
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const valueRaw = line.slice(eqIndex + 1).trim();

    if (section === "") {
      if (key === "ipv4") {
        const str = unquoteTomlString(valueRaw);
        const ipOnly = str?.split("/")[0]?.trim() ?? "";
        if (NodeNet.isIPv4(ipOnly)) {
          ipv4Address = ipOnly;
        }
      } else if (key === "rpc_portal") {
        const str = unquoteTomlString(valueRaw) ?? valueRaw;
        if (/^\d+$/u.test(str)) {
          const parsedPort = Number.parseInt(str, 10);
          if (parsedPort > 0 && parsedPort <= 65535) rpcPortalPort = parsedPort;
        } else {
          const lastColon = str.lastIndexOf(":");
          if (lastColon > 0) {
            const hostPart = str.slice(0, lastColon).trim();
            const portPart = Number.parseInt(str.slice(lastColon + 1).trim(), 10);
            if (portPart > 0 && portPart <= 65535) {
              rpcPortalHost =
                hostPart === "0.0.0.0" || hostPart === "::" || hostPart === "[::]"
                  ? "127.0.0.1"
                  : hostPart;
              rpcPortalPort = portPart;
            }
          }
        }
      } else if (key === "tcp_whitelist" && valueRaw.startsWith("[") && valueRaw.endsWith("]")) {
        const inner = valueRaw.slice(1, -1).trim();
        tcpWhitelist = inner
          ? inner
              .split(",")
              .map((token) => unquoteTomlString(token) ?? token.trim())
              .filter((token) => token.length > 0)
          : [];
      }
    } else if (section === "port_forward") {
      const current = portForwards.at(-1);
      const str = unquoteTomlString(valueRaw);
      if (!current || !str) continue;
      if (key === "proto") current.proto = str.toLowerCase();
      else if (key === "bind_addr") current.bindAddr = str;
      else if (key === "dst_addr") current.dstAddr = str;
    }
  }

  const validForwards: EasyTierPortForwardRule[] = [];
  for (const item of portForwards) {
    const proto = item.proto ?? "tcp";
    if (proto !== "tcp" || !item.bindAddr || !item.dstAddr) continue;
    validForwards.push({ proto, bindAddr: item.bindAddr, dstAddr: item.dstAddr });
  }

  return {
    ipv4Address,
    rpcPortalHost,
    rpcPortalPort,
    tcpWhitelist,
    portForwards: validForwards,
  };
}

export function easyTierWhitelistAllowsPort(
  whitelist: ReadonlyArray<string> | null,
  port: number,
): boolean {
  if (whitelist === null) return true;
  if (whitelist.length === 0) return false;
  for (const entry of whitelist) {
    if (entry === "*") return true;
    if (/^\d+$/u.test(entry) && Number.parseInt(entry, 10) === port) return true;
    const rangeMatch = /^(\d+)-(\d+)$/u.exec(entry);
    if (rangeMatch) {
      const low = Number.parseInt(rangeMatch[1]!, 10);
      const high = Number.parseInt(rangeMatch[2]!, 10);
      if (port >= low && port <= high) return true;
    }
  }
  return false;
}

export function probeLoopbackTcpPort(
  host: string,
  port: number,
  timeoutMs = LOOPBACK_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  if (port <= 0 || port > 65535) return Promise.resolve(false);
  const normalizedHost = host.replace(/^\[|\]$/gu, "").toLowerCase();
  if (
    normalizedHost !== "127.0.0.1" &&
    normalizedHost !== "localhost" &&
    normalizedHost !== "::1"
  ) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const socket = NodeNet.connect({ host: normalizedHost, port, timeout: timeoutMs });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function listCandidateEasyTierConfigPaths(explicitPath?: string): Promise<string[]> {
  const override = explicitPath ?? process.env.COBYTE_EASYTIER_CONFIG;
  if (override?.trim()) return [override.trim()];
  const configDir = NodePath.join(NodeOS.homedir(), ".easytier", "config");
  try {
    const entries = await NodeFSP.readdir(configDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".toml"))
      .map((entry) => NodePath.join(configDir, entry.name));
  } catch {
    return [];
  }
}

/** Discovers active local EasyTier host virtual IPv4 addresses whose `rpc_portal` is live and `tcp_whitelist` permits `targetPort`. */
export async function discoverActiveEasyTierHostIpv4s(
  targetPort: number,
  explicitConfigPath?: string,
): Promise<ReadonlyArray<string>> {
  const paths = await listCandidateEasyTierConfigPaths(explicitConfigPath);
  const discovered: string[] = [];
  for (const configPath of paths) {
    try {
      const content = await NodeFSP.readFile(configPath, "utf8");
      const parsed = parseEasyTierConfigToml(content);
      if (!parsed.ipv4Address) continue;
      if (!easyTierWhitelistAllowsPort(parsed.tcpWhitelist, targetPort)) continue;
      const alive = await probeLoopbackTcpPort(parsed.rpcPortalHost, parsed.rpcPortalPort);
      if (alive && !discovered.includes(parsed.ipv4Address)) {
        discovered.push(parsed.ipv4Address);
      }
    } catch {
      // Ignore unreadable or malformed local config files.
    }
  }
  return discovered;
}

/** Discovers active local EasyTier client `[[port_forward]]` rules (`http://<bind_addr>` -> `<dst_addr>`) whose `rpc_portal` is live. */
export async function discoverActiveEasyTierPortForwards(
  explicitConfigPath?: string,
): Promise<ReadonlyArray<{ readonly localOrigin: string; readonly targetHostPort: string }>> {
  const paths = await listCandidateEasyTierConfigPaths(explicitConfigPath);
  const forwards: Array<{ readonly localOrigin: string; readonly targetHostPort: string }> = [];
  for (const configPath of paths) {
    try {
      const content = await NodeFSP.readFile(configPath, "utf8");
      const parsed = parseEasyTierConfigToml(content);
      if (parsed.portForwards.length === 0) continue;
      const alive = await probeLoopbackTcpPort(parsed.rpcPortalHost, parsed.rpcPortalPort);
      if (!alive) continue;
      for (const rule of parsed.portForwards) {
        const bindHost = rule.bindAddr.startsWith("0.0.0.0:")
          ? `127.0.0.1:${rule.bindAddr.slice("0.0.0.0:".length)}`
          : rule.bindAddr;
        try {
          const origin = new URL(`http://${bindHost}`).origin;
          forwards.push({ localOrigin: origin, targetHostPort: rule.dstAddr });
        } catch {
          // Ignore malformed bind address.
        }
      }
    } catch {
      // Ignore unreadable or malformed local config files.
    }
  }
  return forwards;
}

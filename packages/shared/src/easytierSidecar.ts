// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off -- Sidecar supervisor manages isolated OS child processes and ephemeral local ports.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeDns from "node:dns";
import * as NodeDgram from "node:dgram";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const EASYTIER_PINNED_VERSION = "v2.6.4" as const;

export interface EasyTierMeshCredentials {
  readonly networkName: string;
  readonly networkSecret: string;
}

export interface EasyTierSignalingPeerOptions {
  readonly relayUrl?: string | null | undefined;
  readonly envPeers?: string | undefined;
  readonly lookupIpv4?: ((hostname: string) => Promise<ReadonlyArray<string>>) | undefined;
}

export interface EasyTierResolveBinaryOptions {
  readonly explicitPath?: string | undefined;
  readonly resourcesPath?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly arch?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
}

export interface EasyTierHostTunnelConfig {
  readonly networkName: string;
  readonly networkSecret: string;
  readonly peers: ReadonlyArray<string>;
  readonly hostPort: number;
  readonly hostVirtualIpv4?: string | undefined;
  readonly binaryPath?: string | undefined;
}

export interface EasyTierHostTunnelHandle {
  readonly hostVirtualIpv4: string;
  readonly hostPort: number;
  readonly rpcPort: number;
  readonly peers: ReadonlyArray<string>;
  readonly pid: number | null;
}

export interface EasyTierClientTunnelConfig {
  readonly connectionId: string;
  readonly deviceId: string;
  readonly networkName: string;
  readonly networkSecret: string;
  readonly peers: ReadonlyArray<string>;
  readonly hostVirtualIpv4: string;
  readonly hostPort: number;
  readonly binaryPath?: string | undefined;
}

export interface EasyTierClientTunnelHandle {
  readonly localOrigin: string;
  readonly localPort: number;
  readonly targetHostPort: string;
  readonly clientVirtualIpv4: string;
  readonly rpcPort: number;
  readonly pid: number | null;
}

const ALLOWED_PEER_PROTOCOLS = new Set(["ws:", "wss:", "tcp:", "udp:", "quic:", "wg:"]);
const NETWORK_NAME_PATTERN = /^cobyte-[a-z0-9_-]{8,48}$/iu;
const MAX_SIGNALING_PEERS = 6;
const RPC_READY_WAIT_MS = 1_200;
const RPC_READY_POLL_MS = 60;
const RESTART_INITIAL_DELAY_MS = 1_500;
const RESTART_MAX_DELAY_MS = 30_000;

const activeChildren = new Set<NodeChildProcess.ChildProcess>();
let exitHookInstalled = false;

function ensureExitCleanupHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", () => {
    for (const child of activeChildren) {
      try {
        child.kill();
      } catch {
        // Ignore teardown errors during process exit.
      }
    }
    activeChildren.clear();
  });
}

function currentPlatform(): NodeJS.Platform {
  // oxlint-disable-next-line cobyte/no-global-process-runtime -- Pure zero-Effect Node-stdlib sidecar module accepts explicit platform overrides in tests.
  return NodeOS.platform();
}

function currentArch(): string {
  // oxlint-disable-next-line cobyte/no-global-process-runtime -- Pure zero-Effect Node-stdlib sidecar module accepts explicit arch overrides in tests.
  return NodeOS.arch();
}

export function easyTierExecutableName(platform: NodeJS.Platform = currentPlatform()): string {
  return platform === "win32" ? "easytier-core.exe" : "easytier-core";
}

export function easyTierCachePlatformKey(
  platform: NodeJS.Platform = currentPlatform(),
  arch: string = currentArch(),
): string | null {
  const normalizedArch = arch === "arm64" ? "arm64" : arch === "x64" ? "x64" : null;
  if (!normalizedArch) return null;
  if (platform === "win32") return `win-${normalizedArch}`;
  if (platform === "darwin") return `mac-${normalizedArch}`;
  if (platform === "linux") return `linux-${normalizedArch}`;
  return null;
}

export function generateEasyTierMeshCredentials(): EasyTierMeshCredentials {
  return {
    networkName: `cobyte-${NodeCrypto.randomBytes(8).toString("hex")}`,
    networkSecret: NodeCrypto.randomBytes(32).toString("base64url"),
  };
}

export function isValidEasyTierMeshCredentials(value: unknown): value is EasyTierMeshCredentials {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.networkName === "string" &&
    NETWORK_NAME_PATTERN.test(record.networkName) &&
    typeof record.networkSecret === "string" &&
    record.networkSecret.length >= 24 &&
    record.networkSecret.length <= 128 &&
    !/\s/u.test(record.networkSecret)
  );
}

export function deriveEasyTierSubnetOctet(networkName: string): number {
  const digest = NodeCrypto.createHash("sha256").update(networkName, "utf8").digest();
  return 20 + ((digest[0] ?? 0) % 230);
}

export function deriveEasyTierHostIpv4(networkName: string): string {
  return `10.144.${deriveEasyTierSubnetOctet(networkName)}.1`;
}

export function deriveEasyTierClientIpv4(networkName: string, deviceId: string): string {
  const subnet = deriveEasyTierSubnetOctet(networkName);
  const digest = NodeCrypto.createHash("sha256")
    .update(`${networkName}|${deviceId}`, "utf8")
    .digest();
  const hostOctet = 2 + ((digest[0] ?? 0) % 252);
  return `10.144.${subnet}.${hostOctet}`;
}

export function isPublicSignalingIpv4(raw: string): boolean {
  const ip = raw.trim();
  if (!NodeNet.isIPv4(ip)) return false;
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a = -1, b = -1] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}

function isNonPublicRelayHostname(rawHost: string): boolean {
  const host = rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/gu, "");
  if (!host || host === "localhost" || host === "::1" || host.endsWith(".local")) return true;
  if (NodeNet.isIPv4(host)) {
    return !isPublicSignalingIpv4(host);
  }
  if (NodeNet.isIPv6(host)) {
    return host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
  }
  return false;
}

export function sanitizeEasyTierPeerUri(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PEER_PROTOCOLS.has(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname) return null;
    const port =
      parsed.port || (parsed.protocol === "wss:" ? "443" : parsed.protocol === "ws:" ? "80" : "");
    const hostWithPort = port ? `${parsed.hostname}:${port}` : parsed.host;
    const pathname = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/u, "");
    return `${parsed.protocol}//${hostWithPort}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

async function defaultLookupIpv4(hostname: string): Promise<ReadonlyArray<string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      NodeDns.promises.lookup(hostname, { all: true, family: 4 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS lookup timeout")), 2_000);
      }),
    ]);
    return records.map((entry) => entry.address);
  } catch {
    return [];
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function deriveEasyTierSignalingPeers(
  options: EasyTierSignalingPeerOptions,
): Promise<ReadonlyArray<string>> {
  const peers: string[] = [];
  const seen = new Set<string>();
  const addPeer = (candidate: string | null) => {
    if (!candidate || seen.has(candidate) || peers.length >= MAX_SIGNALING_PEERS) return;
    seen.add(candidate);
    peers.push(candidate);
  };

  const rawEnvPeers = options.envPeers ?? process.env.COBYTE_EASYTIER_PEERS ?? "";
  for (const token of rawEnvPeers.split(/[\s,;]+/u)) {
    addPeer(sanitizeEasyTierPeerUri(token));
  }

  const relayUrl = options.relayUrl?.trim();
  if (relayUrl) {
    try {
      const parsed = new URL(relayUrl);
      const isHttpOrWs =
        parsed.protocol === "http:" ||
        parsed.protocol === "https:" ||
        parsed.protocol === "ws:" ||
        parsed.protocol === "wss:";
      if (isHttpOrWs && !isNonPublicRelayHostname(parsed.hostname)) {
        if (NodeNet.isIPv4(parsed.hostname)) {
          if (isPublicSignalingIpv4(parsed.hostname)) {
            addPeer(sanitizeEasyTierPeerUri(`ws://${parsed.hostname}:80`));
          }
        } else {
          const lookup = options.lookupIpv4 ?? defaultLookupIpv4;
          const ipv4List = await lookup(parsed.hostname).catch(() => []);
          for (const ipv4 of ipv4List) {
            if (isPublicSignalingIpv4(ipv4)) {
              addPeer(sanitizeEasyTierPeerUri(`ws://${ipv4}:80`));
            }
          }
        }
        const wsScheme = parsed.protocol === "https:" || parsed.protocol === "wss:" ? "wss" : "ws";
        addPeer(sanitizeEasyTierPeerUri(`${wsScheme}://${parsed.host}/_easytier`));
      }
    } catch {
      // Ignore malformed relayUrl.
    }
  }

  return peers;
}

async function isUsableEasyTierBinary(
  candidatePath: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  try {
    const stat = await NodeFSP.stat(candidatePath);
    if (!stat.isFile()) return false;
    if (platform !== "win32" && (stat.mode & 0o111) === 0) {
      return false;
    }
    if (platform === "win32") {
      // Windows PE loader requires Packet.dll beside easytier-core.exe even in --no-tun mode.
      const packetDllPath = NodePath.join(NodePath.dirname(candidatePath), "Packet.dll");
      const dllStat = await NodeFSP.stat(packetDllPath).catch(() => null);
      if (!dllStat?.isFile()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function resolveEasyTierBinaryPath(
  options?: EasyTierResolveBinaryOptions,
): Promise<string | null> {
  const env = options?.env ?? process.env;
  const disabled = env.COBYTE_DISABLE_MANAGED_EASYTIER?.trim().toLowerCase();
  if (disabled === "1" || disabled === "true") {
    return null;
  }

  const platform = options?.platform ?? currentPlatform();
  const arch = options?.arch ?? currentArch();
  const exeName = easyTierExecutableName(platform);
  const cacheKey = easyTierCachePlatformKey(platform, arch);
  const electronResourcesPath =
    options?.resourcesPath ??
    (process as NodeJS.Process & { readonly resourcesPath?: string }).resourcesPath;
  const homeDir = NodeOS.homedir();
  const execDir = NodePath.dirname(process.execPath);

  const rawCandidates: Array<string | undefined> = [
    options?.explicitPath,
    env.COBYTE_EASYTIER_BINARY_PATH,
    electronResourcesPath ? NodePath.join(electronResourcesPath, "easytier", exeName) : undefined,
    NodePath.join(execDir, "resources", "easytier", exeName),
    NodePath.join(execDir, "easytier", exeName),
    NodePath.resolve(import.meta.dirname, "../easytier", exeName),
    NodePath.resolve(import.meta.dirname, "../../easytier", exeName),
    ...(cacheKey
      ? [
          NodePath.resolve(
            import.meta.dirname,
            "../../../../native/easytier/cache",
            cacheKey,
            exeName,
          ),
          NodePath.resolve(
            import.meta.dirname,
            "../../../native/easytier/cache",
            cacheKey,
            exeName,
          ),
        ]
      : []),
    homeDir ? NodePath.join(homeDir, ".cobyte", "bin", "easytier", exeName) : undefined,
    homeDir ? NodePath.join(homeDir, ".easytier", "bin", exeName) : undefined,
  ];

  const seen = new Set<string>();
  for (const candidate of rawCandidates) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    const resolved = NodePath.resolve(trimmed);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (await isUsableEasyTierBinary(resolved, platform)) {
      return resolved;
    }
  }
  return null;
}

async function allocateFreeTcpPort(host = "127.0.0.1"): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((err) => {
        if (err || port <= 0) {
          reject(err ?? new Error("Failed to allocate ephemeral TCP port"));
        } else {
          resolve(port);
        }
      });
    });
  });
}

async function allocateFreeUdpPort(type: "udp4" | "udp6"): Promise<number | null> {
  return new Promise<number | null>((resolve) => {
    let socket: NodeDgram.Socket;
    try {
      socket = NodeDgram.createSocket(type);
    } catch {
      resolve(null);
      return;
    }
    socket.unref();
    socket.once("error", () => {
      try {
        socket.close();
      } catch {
        // Ignore close error.
      }
      resolve(null);
    });
    const bindHost = type === "udp6" ? "::" : "0.0.0.0";
    socket.bind(0, bindHost, () => {
      let port: number | null = null;
      try {
        const addr = socket.address();
        port = typeof addr === "object" && addr.port > 0 ? addr.port : null;
      } catch {
        port = null;
      }
      try {
        socket.close(() => resolve(port));
      } catch {
        resolve(port);
      }
    });
  });
}

async function isLoopbackPortListening(port: number, timeoutMs = 150): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new NodeNet.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, "127.0.0.1");
  });
}

async function waitForPortsReady(
  child: NodeChildProcess.ChildProcess,
  ports: ReadonlyArray<number>,
  maxWaitMs = RPC_READY_WAIT_MS,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.killed) {
      return false;
    }
    const checks = await Promise.all(ports.map((port) => isLoopbackPortListening(port)));
    if (checks.every(Boolean)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, RPC_READY_POLL_MS));
  }
  return child.exitCode === null && !child.killed;
}

interface ManagedProcessState {
  specKey: string;
  desired: boolean;
  child: NodeChildProcess.ChildProcess | null;
  restartTimer: ReturnType<typeof setTimeout> | null;
  restartDelayMs: number;
  rpcPort: number;
  localForwardPort: number;
  virtualIpv4: string;
}

function terminateChild(child: NodeChildProcess.ChildProcess | null): void {
  if (!child) return;
  activeChildren.delete(child);
  if (child.exitCode === null && !child.killed) {
    try {
      child.kill();
    } catch {
      // Ignore kill errors on already-exited processes.
    }
  }
}

/**
 * Supervises the Host-side user-space (`--no-tun --use-smoltcp`) `easytier-core` sidecar
 * exposing exclusively the local CoByte server TCP port over an encrypted private P2P mesh.
 */
export class EasyTierHostSupervisor {
  private state: ManagedProcessState | null = null;
  private activeConfig: EasyTierHostTunnelConfig | null = null;
  private lockChain: Promise<void> = Promise.resolve();

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  ensureRunning(config: EasyTierHostTunnelConfig): Promise<EasyTierHostTunnelHandle | null> {
    return this.withLock(async () => {
      const sanitizedPeers = config.peers
        .map((peer) => sanitizeEasyTierPeerUri(peer))
        .filter((peer): peer is string => peer !== null);
      if (
        !isValidEasyTierMeshCredentials(config) ||
        sanitizedPeers.length === 0 ||
        config.hostPort < 1 ||
        config.hostPort > 65535
      ) {
        this.stopUnlocked();
        return null;
      }

      const binaryPath = await resolveEasyTierBinaryPath({ explicitPath: config.binaryPath });
      if (!binaryPath) {
        this.stopUnlocked();
        return null;
      }

      const hostVirtualIpv4 =
        config.hostVirtualIpv4 && NodeNet.isIPv4(config.hostVirtualIpv4)
          ? config.hostVirtualIpv4
          : deriveEasyTierHostIpv4(config.networkName);
      const specKey = JSON.stringify([
        binaryPath,
        config.networkName,
        config.networkSecret,
        hostVirtualIpv4,
        config.hostPort,
        sanitizedPeers,
      ]);

      if (
        this.state &&
        this.state.desired &&
        this.state.specKey === specKey &&
        this.state.child &&
        this.state.child.exitCode === null &&
        !this.state.child.killed
      ) {
        return {
          hostVirtualIpv4: this.state.virtualIpv4,
          hostPort: config.hostPort,
          rpcPort: this.state.rpcPort,
          peers: sanitizedPeers,
          pid: this.state.child.pid ?? null,
        };
      }

      this.stopUnlocked();
      const normalizedConfig: EasyTierHostTunnelConfig = {
        ...config,
        peers: sanitizedPeers,
        hostVirtualIpv4,
        binaryPath,
      };
      this.activeConfig = normalizedConfig;
      const state: ManagedProcessState = {
        specKey,
        desired: true,
        child: null,
        restartTimer: null,
        restartDelayMs: RESTART_INITIAL_DELAY_MS,
        rpcPort: 0,
        localForwardPort: 0,
        virtualIpv4: hostVirtualIpv4,
      };
      this.state = state;
      const launched = await this.spawnHostInstance(state, normalizedConfig, binaryPath);
      if (!launched) {
        this.stopUnlocked();
        return null;
      }
      return {
        hostVirtualIpv4,
        hostPort: config.hostPort,
        rpcPort: state.rpcPort,
        peers: sanitizedPeers,
        pid: state.child?.pid ?? null,
      };
    });
  }

  private async spawnHostInstance(
    state: ManagedProcessState,
    config: EasyTierHostTunnelConfig,
    binaryPath: string,
  ): Promise<boolean> {
    if (!state.desired || this.state !== state) return false;
    const rpcPort = await allocateFreeTcpPort("127.0.0.1").catch(() => 0);
    if (rpcPort <= 0) return false;
    const udp4Port = await allocateFreeUdpPort("udp4");
    const udp6Port = await allocateFreeUdpPort("udp6");
    state.rpcPort = rpcPort;

    const listeners: string[] = [];
    if (udp4Port) {
      listeners.push(`udp://0.0.0.0:${udp4Port}`);
    }
    if (udp6Port && udp6Port !== udp4Port) {
      listeners.push(`udp://[::]:${udp6Port}`);
    }

    const args: string[] = [
      "--no-tun",
      "--use-smoltcp",
      "--latency-first",
      "--enable-kcp-proxy",
      "--private-mode",
      "true",
      "--ipv4",
      `${state.virtualIpv4}/24`,
      "--rpc-portal",
      `127.0.0.1:${rpcPort}`,
      "--rpc-portal-whitelist",
      "127.0.0.1/32",
      "--tcp-whitelist",
      String(config.hostPort),
      "--udp-whitelist",
      "0",
      ...(listeners.length > 0 ? ["--listeners", ...listeners] : ["--no-listener"]),
      "--peers",
      ...config.peers,
      "--console-log-level",
      "error",
    ];

    ensureExitCleanupHook();
    let child: NodeChildProcess.ChildProcess;
    try {
      child = NodeChildProcess.spawn(binaryPath, args, {
        cwd: NodePath.dirname(binaryPath),
        env: {
          ...process.env,
          ET_NETWORK_NAME: config.networkName,
          ET_NETWORK_SECRET: config.networkSecret,
        },
        stdio: ["ignore", "ignore", "ignore"],
        windowsHide: true,
      });
    } catch {
      return false;
    }

    activeChildren.add(child);
    state.child = child;
    const spawnedAt = Date.now();

    child.once("exit", () => {
      activeChildren.delete(child);
      if (state.child === child) {
        state.child = null;
      }
      if (!state.desired || this.state !== state || this.activeConfig !== config) {
        return;
      }
      if (Date.now() - spawnedAt > 20_000) {
        state.restartDelayMs = RESTART_INITIAL_DELAY_MS;
      }
      const delay = state.restartDelayMs;
      state.restartDelayMs = Math.min(RESTART_MAX_DELAY_MS, delay * 2);
      state.restartTimer = setTimeout(() => {
        state.restartTimer = null;
        void this.withLock(async () => {
          if (state.desired && this.state === state && this.activeConfig === config) {
            await this.spawnHostInstance(state, config, binaryPath);
          }
        });
      }, delay);
      state.restartTimer.unref?.();
    });

    child.once("error", () => {
      activeChildren.delete(child);
    });

    return waitForPortsReady(child, [rpcPort]);
  }

  private stopUnlocked(): void {
    const current = this.state;
    this.state = null;
    this.activeConfig = null;
    if (!current) return;
    current.desired = false;
    if (current.restartTimer) {
      clearTimeout(current.restartTimer);
      current.restartTimer = null;
    }
    terminateChild(current.child);
    current.child = null;
  }

  stop(): Promise<void> {
    return this.withLock(async () => {
      this.stopUnlocked();
    });
  }
}

/**
 * Supervises per-connection Client-side user-space (`--no-tun --use-smoltcp`) `easytier-core`
 * sidecar instances forwarding an ephemeral `127.0.0.1:<port>` directly to the remote Host's
 * virtual P2P IPv4 without creating virtual NICs or requiring administrator privileges.
 */
export class EasyTierClientMeshManager {
  private readonly tunnels = new Map<string, ManagedProcessState>();
  private readonly configs = new Map<string, EasyTierClientTunnelConfig>();
  private lockChain: Promise<void> = Promise.resolve();

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  ensureClientTunnel(
    config: EasyTierClientTunnelConfig,
  ): Promise<EasyTierClientTunnelHandle | null> {
    return this.withLock(async () => {
      const sanitizedPeers = config.peers
        .map((peer) => sanitizeEasyTierPeerUri(peer))
        .filter((peer): peer is string => peer !== null);
      if (
        !config.connectionId ||
        !isValidEasyTierMeshCredentials(config) ||
        sanitizedPeers.length === 0 ||
        !NodeNet.isIPv4(config.hostVirtualIpv4) ||
        config.hostPort < 1 ||
        config.hostPort > 65535
      ) {
        this.releaseUnlocked(config.connectionId);
        return null;
      }

      const binaryPath = await resolveEasyTierBinaryPath({ explicitPath: config.binaryPath });
      if (!binaryPath) {
        this.releaseUnlocked(config.connectionId);
        return null;
      }

      const clientVirtualIpv4 = deriveEasyTierClientIpv4(
        config.networkName,
        config.deviceId || config.connectionId,
      );
      const targetHostPort = `${config.hostVirtualIpv4}:${Math.trunc(config.hostPort)}`;
      const specKey = JSON.stringify([
        binaryPath,
        config.networkName,
        config.networkSecret,
        clientVirtualIpv4,
        targetHostPort,
        sanitizedPeers,
      ]);

      const existing = this.tunnels.get(config.connectionId);
      if (
        existing &&
        existing.desired &&
        existing.specKey === specKey &&
        existing.child &&
        existing.child.exitCode === null &&
        !existing.child.killed &&
        existing.localForwardPort > 0
      ) {
        return {
          localOrigin: `http://127.0.0.1:${existing.localForwardPort}`,
          localPort: existing.localForwardPort,
          targetHostPort,
          clientVirtualIpv4: existing.virtualIpv4,
          rpcPort: existing.rpcPort,
          pid: existing.child.pid ?? null,
        };
      }

      this.releaseUnlocked(config.connectionId);
      const localForwardPort = await allocateFreeTcpPort("127.0.0.1").catch(() => 0);
      if (localForwardPort <= 0) {
        return null;
      }

      const normalizedConfig: EasyTierClientTunnelConfig = {
        ...config,
        peers: sanitizedPeers,
        binaryPath,
      };
      const state: ManagedProcessState = {
        specKey,
        desired: true,
        child: null,
        restartTimer: null,
        restartDelayMs: RESTART_INITIAL_DELAY_MS,
        rpcPort: 0,
        localForwardPort,
        virtualIpv4: clientVirtualIpv4,
      };
      this.configs.set(config.connectionId, normalizedConfig);
      this.tunnels.set(config.connectionId, state);

      const launched = await this.spawnClientInstance(
        config.connectionId,
        state,
        normalizedConfig,
        binaryPath,
      );
      if (!launched) {
        this.releaseUnlocked(config.connectionId);
        return null;
      }

      return {
        localOrigin: `http://127.0.0.1:${state.localForwardPort}`,
        localPort: state.localForwardPort,
        targetHostPort,
        clientVirtualIpv4,
        rpcPort: state.rpcPort,
        pid: state.child?.pid ?? null,
      };
    });
  }

  private async spawnClientInstance(
    connectionId: string,
    state: ManagedProcessState,
    config: EasyTierClientTunnelConfig,
    binaryPath: string,
  ): Promise<boolean> {
    if (!state.desired || this.tunnels.get(connectionId) !== state) return false;
    const rpcPort = await allocateFreeTcpPort("127.0.0.1").catch(() => 0);
    if (rpcPort <= 0) return false;
    const udp4Port = await allocateFreeUdpPort("udp4");
    const udp6Port = await allocateFreeUdpPort("udp6");
    state.rpcPort = rpcPort;

    const listeners: string[] = [];
    if (udp4Port) {
      listeners.push(`udp://0.0.0.0:${udp4Port}`);
    }
    if (udp6Port && udp6Port !== udp4Port) {
      listeners.push(`udp://[::]:${udp6Port}`);
    }

    const targetHostPort = `${config.hostVirtualIpv4}:${Math.trunc(config.hostPort)}`;
    const args: string[] = [
      "--no-tun",
      "--use-smoltcp",
      "--latency-first",
      "--enable-kcp-proxy",
      "--private-mode",
      "true",
      "--ipv4",
      `${state.virtualIpv4}/24`,
      "--rpc-portal",
      `127.0.0.1:${rpcPort}`,
      "--rpc-portal-whitelist",
      "127.0.0.1/32",
      "--tcp-whitelist",
      "0",
      "--udp-whitelist",
      "0",
      "--port-forward",
      `tcp://127.0.0.1:${state.localForwardPort}/${targetHostPort}`,
      ...(listeners.length > 0 ? ["--listeners", ...listeners] : ["--no-listener"]),
      "--peers",
      ...config.peers,
      "--console-log-level",
      "error",
    ];

    ensureExitCleanupHook();
    let child: NodeChildProcess.ChildProcess;
    try {
      child = NodeChildProcess.spawn(binaryPath, args, {
        cwd: NodePath.dirname(binaryPath),
        env: {
          ...process.env,
          ET_NETWORK_NAME: config.networkName,
          ET_NETWORK_SECRET: config.networkSecret,
        },
        stdio: ["ignore", "ignore", "ignore"],
        windowsHide: true,
      });
    } catch {
      return false;
    }

    activeChildren.add(child);
    state.child = child;
    const spawnedAt = Date.now();

    child.once("exit", () => {
      activeChildren.delete(child);
      if (state.child === child) {
        state.child = null;
      }
      if (
        !state.desired ||
        this.tunnels.get(connectionId) !== state ||
        this.configs.get(connectionId) !== config
      ) {
        return;
      }
      if (Date.now() - spawnedAt > 20_000) {
        state.restartDelayMs = RESTART_INITIAL_DELAY_MS;
      }
      const delay = state.restartDelayMs;
      state.restartDelayMs = Math.min(RESTART_MAX_DELAY_MS, delay * 2);
      state.restartTimer = setTimeout(() => {
        state.restartTimer = null;
        void this.withLock(async () => {
          if (
            state.desired &&
            this.tunnels.get(connectionId) === state &&
            this.configs.get(connectionId) === config
          ) {
            await this.spawnClientInstance(connectionId, state, config, binaryPath);
          }
        });
      }, delay);
      state.restartTimer.unref?.();
    });

    child.once("error", () => {
      activeChildren.delete(child);
    });

    return waitForPortsReady(child, [rpcPort, state.localForwardPort]);
  }

  private releaseUnlocked(connectionId: string): void {
    const current = this.tunnels.get(connectionId);
    this.tunnels.delete(connectionId);
    this.configs.delete(connectionId);
    if (!current) return;
    current.desired = false;
    if (current.restartTimer) {
      clearTimeout(current.restartTimer);
      current.restartTimer = null;
    }
    terminateChild(current.child);
    current.child = null;
  }

  releaseClientTunnel(connectionId: string): Promise<void> {
    return this.withLock(async () => {
      this.releaseUnlocked(connectionId);
    });
  }

  stopAll(): Promise<void> {
    return this.withLock(async () => {
      for (const connectionId of this.tunnels.keys()) {
        this.releaseUnlocked(connectionId);
      }
    });
  }
}

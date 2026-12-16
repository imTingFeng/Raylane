// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Bounded 60s LAN direct candidate exchange and E2EE probe verification.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";

export const LAN_CANDIDATE_WINDOW_SECONDS = 60 as const;
export const LAN_CANDIDATE_WINDOW_MS = 60_000 as const;
export const LAN_DIRECT_MAX_RETRIES = 3 as const;
export const LAN_DIRECT_FALLBACK_BUDGET_MS = 5_000 as const;

export type LanAddressFamily = "ipv4" | "ipv6";

/** Sanitized LAN candidate exposed only during the bounded 60s exchange window (no business or secret fields). */
export interface LanCandidateEndpoint {
  readonly hostId: string;
  readonly family: LanAddressFamily;
  readonly address: string;
  readonly port: number;
  readonly scheme: "https" | "http";
  readonly fingerprint: string;
  readonly nonce: string;
  readonly expiresAt: number;
}

export interface LanP2pMeshOffer {
  readonly provider: "easytier";
  readonly networkName: string;
  readonly networkSecret: string;
  readonly peers: ReadonlyArray<string>;
  readonly hostVirtualIpv4: string;
  readonly hostPort: number;
  readonly hostScheme: "https" | "http";
}

export interface LanCandidateExchangePayload {
  readonly enabled: boolean;
  readonly hostId: string;
  readonly windowSeconds: typeof LAN_CANDIDATE_WINDOW_SECONDS;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly nonce: string;
  readonly fingerprint: string;
  readonly candidates: ReadonlyArray<LanCandidateEndpoint>;
  readonly p2pMesh?: LanP2pMeshOffer | undefined;
}

export interface LanDirectRawEndpoint {
  readonly address: string;
  readonly port: number;
  readonly scheme?: "https" | "http" | undefined;
  readonly kind?: "p2p" | "lan" | undefined;
}

export interface LanProbeReply {
  readonly ok: true;
  readonly hostId: string;
  readonly fingerprint: string;
  readonly nonce: string;
  readonly echoedAt: number;
}

/** Deterministic SHA-256 fingerprint of the host's Ed25519 SPKI signing key (or TLS cert digest). */
export function deriveHostKeyFingerprint(spkiBase64Url: string): string {
  const digest = NodeCrypto.createHash("sha256").update(spkiBase64Url, "utf8").digest("base64url");
  return `sha256:${digest}`;
}

/**
 * Accepts RFC1918 IPv4, Tailscale/P2P CGNAT (`100.64.0.0/10`), IPv6 ULA (`fc00::/7`), or loopback
 * addresses; blocks link-local/cloud metadata (`169.254.0.0/16`, `fe80::/10`), proxy fake-IP
 * (`198.18.0.0/15`), and public internet IPs.
 */
export function isPrivateLanAddress(raw: string): boolean {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/gu, "");
  if (!host) return false;
  if (host === "localhost" || host === "::1") return true;
  const v4 = host.startsWith("::ffff:") ? host.slice(7) : host;
  if (NodeNet.isIPv4(v4)) {
    const parts = v4.split(".").map(Number);
    if (parts.length !== 4) return false;
    const [a = -1, b = -1] = parts;
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (NodeNet.isIPv6(host)) {
    return host.startsWith("fc") || host.startsWith("fd");
  }
  return false;
}

/** Identifies P2P overlay addresses (CGNAT 100.64.0.0/10, EasyTier 10.144/16 & 10.126/16, IPv6 ULA). */
export function isP2pOverlayAddress(raw: string): boolean {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/gu, "");
  if (!host) return false;
  const v4 = host.startsWith("::ffff:") ? host.slice(7) : host;
  if (NodeNet.isIPv4(v4)) {
    const [a = -1, b = -1] = v4.split(".").map(Number);
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 10 && (b === 144 || b === 126)) return true;
    return false;
  }
  if (NodeNet.isIPv6(host)) {
    return (host.startsWith("fc") || host.startsWith("fd")) && host !== "::1";
  }
  return false;
}

function candidatePriorityRank(endpoint: LanDirectRawEndpoint, address: string): number {
  const lower = address.toLowerCase();
  if (lower === "localhost" || lower === "::1" || lower.startsWith("127.")) return 2;
  if (endpoint.kind === "p2p" || isP2pOverlayAddress(address)) return 0;
  return 1;
}

function resolveAddressFamily(address: string): LanAddressFamily | null {
  const bare = address.trim().replace(/^\[|\]$/gu, "");
  if (bare === "localhost" || NodeNet.isIPv4(bare)) return "ipv4";
  if (NodeNet.isIPv6(bare)) return "ipv6";
  return null;
}

function sanitizeP2pMeshOffer(
  raw: LanP2pMeshOffer | null | undefined,
): LanP2pMeshOffer | undefined {
  if (!raw || raw.provider !== "easytier") return undefined;
  const networkName = raw.networkName.trim();
  const networkSecret = raw.networkSecret.trim();
  const hostVirtualIpv4 = raw.hostVirtualIpv4.trim();
  const hostPort = Math.trunc(raw.hostPort);
  if (
    !networkName ||
    networkName.length > 64 ||
    !networkSecret ||
    networkSecret.length < 16 ||
    networkSecret.length > 128 ||
    !NodeNet.isIPv4(hostVirtualIpv4) ||
    !isPrivateLanAddress(hostVirtualIpv4) ||
    hostPort < 1 ||
    hostPort > 65535
  ) {
    return undefined;
  }
  const peers = raw.peers
    .map((peer) => peer.trim())
    .filter((peer) => peer.length > 0 && peer.length <= 256)
    .slice(0, 6);
  if (peers.length === 0) return undefined;
  return {
    provider: "easytier",
    networkName,
    networkSecret,
    peers,
    hostVirtualIpv4,
    hostPort,
    hostScheme: raw.hostScheme === "https" ? "https" : "http",
  };
}

/**
 * Builds a bounded (<= 60s) LAN candidate offer containing exclusively transport-selection metadata.
 * Non-private, link-local, or malformed endpoints are dropped rather than leaked.
 */
export function buildLanCandidateOffer(input: {
  readonly enabled: boolean;
  readonly hostId: string;
  readonly fingerprint: string;
  readonly endpoints: ReadonlyArray<LanDirectRawEndpoint>;
  readonly p2pMesh?: LanP2pMeshOffer | null | undefined;
  readonly ttlMs?: number | undefined;
  readonly now?: number | undefined;
}): LanCandidateExchangePayload {
  const now = input.now ?? Date.now();
  const boundedTtl = Math.min(
    LAN_CANDIDATE_WINDOW_MS,
    Math.max(1_000, Math.floor(input.ttlMs ?? LAN_CANDIDATE_WINDOW_MS)),
  );
  const expiresAt = now + boundedTtl;
  const nonce = NodeCrypto.randomBytes(16).toString("base64url");
  if (!input.enabled) {
    return {
      enabled: false,
      hostId: input.hostId,
      windowSeconds: LAN_CANDIDATE_WINDOW_SECONDS,
      issuedAt: now,
      expiresAt,
      nonce,
      fingerprint: input.fingerprint,
      candidates: [],
    };
  }

  const sanitizedMesh = sanitizeP2pMeshOffer(input.p2pMesh);
  const rawEndpoints: ReadonlyArray<LanDirectRawEndpoint> = sanitizedMesh
    ? [
        {
          address: sanitizedMesh.hostVirtualIpv4,
          port: sanitizedMesh.hostPort,
          scheme: sanitizedMesh.hostScheme,
          kind: "p2p",
        },
        ...input.endpoints,
      ]
    : input.endpoints;

  const seen = new Set<string>();
  const ranked: Array<{
    readonly rank: number;
    readonly index: number;
    readonly candidate: LanCandidateEndpoint;
  }> = [];
  for (let index = 0; index < rawEndpoints.length; index++) {
    const endpoint = rawEndpoints[index]!;
    const address = endpoint.address.trim().replace(/^\[|\]$/gu, "");
    const family = resolveAddressFamily(address);
    const port = Math.trunc(endpoint.port);
    if (!family || !isPrivateLanAddress(address) || port < 1 || port > 65535) {
      continue;
    }
    const scheme: "https" | "http" = endpoint.scheme === "https" ? "https" : "http";
    const key = `${scheme}|${address}|${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ranked.push({
      rank: candidatePriorityRank(endpoint, address),
      index,
      candidate: {
        hostId: input.hostId,
        family,
        address,
        port,
        scheme,
        fingerprint: input.fingerprint,
        nonce,
        expiresAt,
      },
    });
  }
  ranked.sort((left, right) => left.rank - right.rank || left.index - right.index);
  const candidates = ranked.map((item) => item.candidate);

  return {
    enabled: true,
    hostId: input.hostId,
    windowSeconds: LAN_CANDIDATE_WINDOW_SECONDS,
    issuedAt: now,
    expiresAt,
    nonce,
    fingerprint: input.fingerprint,
    candidates,
    ...(sanitizedMesh ? { p2pMesh: sanitizedMesh } : {}),
  };
}

/** Verifies an authenticated E2EE `lan.probe` request against the active bounded offer window. */
export function verifyLanProbe(
  offer: LanCandidateExchangePayload | undefined,
  params: unknown,
  now = Date.now(),
):
  | { readonly ok: true; readonly reply: LanProbeReply }
  | { readonly ok: false; readonly reason: string } {
  if (!offer || !offer.enabled) {
    return { ok: false, reason: "LAN direct is disabled." };
  }
  if (offer.expiresAt <= now) {
    return { ok: false, reason: "LAN candidate window expired." };
  }
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return { ok: false, reason: "Invalid LAN probe payload." };
  }
  const body = params as Record<string, unknown>;
  const nonce = typeof body.nonce === "string" ? body.nonce : "";
  const fingerprint = typeof body.fingerprint === "string" ? body.fingerprint : "";
  if (!nonce || !fingerprint) {
    return { ok: false, reason: "Missing LAN probe nonce or fingerprint." };
  }
  const nonceBuf = Buffer.from(nonce, "utf8");
  const expectedNonceBuf = Buffer.from(offer.nonce, "utf8");
  const fpBuf = Buffer.from(fingerprint, "utf8");
  const expectedFpBuf = Buffer.from(offer.fingerprint, "utf8");
  if (
    nonceBuf.length !== expectedNonceBuf.length ||
    !NodeCrypto.timingSafeEqual(nonceBuf, expectedNonceBuf) ||
    fpBuf.length !== expectedFpBuf.length ||
    !NodeCrypto.timingSafeEqual(fpBuf, expectedFpBuf)
  ) {
    return { ok: false, reason: "LAN probe fingerprint or nonce mismatch." };
  }
  return {
    ok: true,
    reply: {
      ok: true,
      hostId: offer.hostId,
      fingerprint: offer.fingerprint,
      nonce: offer.nonce,
      echoedAt: now,
    },
  };
}

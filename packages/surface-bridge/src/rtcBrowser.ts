// @effect-diagnostics globalTimers:off -- Pure browser WebRTC peer adapter reusing RtcExchange over an E2EE negotiated DataChannel.
import { RtcExchange, type RtcPeer, type RtcPeerOptions } from "./rtc.ts";

export const BROWSER_WEBRTC_STUN_URL = "stun:stun.cloudflare.com:3478";
const MAX_CANDIDATES = 48;
const DEFAULT_GATHER_TIMEOUT_MS = 3_500;
const DEFAULT_NEGOTIATION_TIMEOUT_MS = 10_000;

export interface BrowserRtcPeerOptions extends RtcPeerOptions {
  readonly stunUrl?: string | null;
  readonly gatheringTimeoutMs?: number;
  readonly negotiationTimeoutMs?: number;
  readonly PeerConnection?: typeof RTCPeerConnection;
}

function normalizeIp(address: string): string {
  const trimmed = address.trim().replace(/^\[|\]$/gu, "");
  return trimmed.toLowerCase().startsWith("::ffff:") ? trimmed.slice("::ffff:".length) : trimmed;
}

function parseIpv4(address: string): readonly [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function parseIpv6(address: string): readonly number[] | null {
  if (!address.includes(":")) return null;
  const lower = address.toLowerCase();
  const halves = lower.split("::");
  if (halves.length > 2) return null;
  const parsePart = (text: string): number[] | null => {
    if (text.length === 0) return [];
    const tokens = text.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4(token);
        if (!v4) return null;
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/u.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };
  const left = parsePart(halves[0]!);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parsePart(halves[1]!);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function classifyIp(
  raw: string,
): { readonly family: 4 | 6; readonly excluded: boolean; readonly isPrivate: boolean } | null {
  const ip = normalizeIp(raw);
  const v4 = parseIpv4(ip);
  if (v4) {
    const [a, b] = v4;
    const excluded =
      a === 0 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      // RFC 2544 benchmark block used by Clash/Mihomo/Sing-box Fake-IP TUN adapters.
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224;
    const isPrivate =
      a === 10 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168);
    return { family: 4, excluded, isPrivate };
  }
  const v6 = parseIpv6(ip);
  if (!v6) return null;
  const allZero = v6.every((g) => g === 0);
  const loopback =
    v6[0] === 0 &&
    v6[1] === 0 &&
    v6[2] === 0 &&
    v6[3] === 0 &&
    v6[4] === 0 &&
    v6[5] === 0 &&
    v6[6] === 0 &&
    v6[7] === 1;
  const first = v6[0]!;
  const linkLocal = (first & 0xffc0) === 0xfe80;
  const multicast = (first & 0xff00) === 0xff00;
  const ula = (first & 0xfe00) === 0xfc00;
  return {
    family: 6,
    excluded: allZero || loopback || linkLocal || multicast,
    isPrivate: ula,
  };
}

/**
 * Filters a browser-generated SDP description to match the host gateway's strict ICE rules:
 * strips mDNS `.local` hostnames, TCP/relay/prflx candidates, loopback/link-local/Fake-IP
 * ranges, optionally drops private addresses with redacted raddr/rport, and caps at 48 entries.
 */
export function filterBrowserSdp(sdp: string, options: RtcPeerOptions = {}): string {
  const eol = sdp.includes("\r\n") ? "\r\n" : "\n";
  const allowPrivatePeers = options.allowPrivatePeers !== false;
  const nonCandidates: string[] = [];
  const keptCandidates: Array<{ readonly priority: number; readonly line: string }> = [];

  for (const line of sdp.split(/\r?\n/u)) {
    if (!line.startsWith("a=candidate:")) {
      nonCandidates.push(line);
      continue;
    }
    const tokens = line.split(/\s+/u);
    const [, component, protocol, , address, portText, marker, kind] = tokens;
    if (
      component !== "1" ||
      protocol?.toLowerCase() !== "udp" ||
      !address ||
      !portText ||
      !/^\d{1,5}$/u.test(portText) ||
      marker !== "typ" ||
      (kind !== "host" && kind !== "srflx")
    ) {
      continue;
    }
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;

    const info = classifyIp(address);
    if (!info || info.excluded) continue;
    if (!allowPrivatePeers && info.isPrivate) continue;

    const raddrIndex = tokens.indexOf("raddr", 8);
    const raddr = raddrIndex !== -1 ? tokens[raddrIndex + 1] : undefined;
    if (raddr) {
      const raddrInfo = classifyIp(raddr);
      // Some browser offers already hide the related address. The public srflx
      // candidate remains routable even if it is the only non-mDNS address.
      const masked =
        kind === "srflx" &&
        (raddr === "0.0.0.0" || raddr === "::") &&
        tokens[raddrIndex + 2] === "rport" &&
        tokens[raddrIndex + 3] === "0";
      if (raddrInfo?.excluded && !masked) continue;
    }

    let formatted = line;
    if (!allowPrivatePeers && raddr) {
      const updated = [...tokens];
      updated[raddrIndex + 1] = info.family === 6 ? "::" : "0.0.0.0";
      const rportIndex = updated.indexOf("rport", raddrIndex + 2);
      if (rportIndex !== -1 && rportIndex + 1 < updated.length) {
        updated[rportIndex + 1] = "0";
      }
      formatted = updated.join(" ");
    }

    const priority = kind === "srflx" ? 0 : !info.isPrivate ? 1 : 2;
    keptCandidates.push({ priority, line: formatted });
  }

  if (keptCandidates.length === 0) {
    throw new Error("No usable WebRTC ICE candidates gathered.");
  }

  keptCandidates.sort((a, b) => a.priority - b.priority);
  const selected = keptCandidates.slice(0, MAX_CANDIDATES).map((entry) => entry.line);

  // Insert kept candidates right before trailing empty line (if any) so SDP ends cleanly.
  const hasTrailingEmpty =
    nonCandidates.length > 0 && nonCandidates[nonCandidates.length - 1] === "";
  const body = hasTrailingEmpty ? nonCandidates.slice(0, -1) : nonCandidates;
  const output = [...body, ...selected, ...(hasTrailingEmpty ? [""] : [])];
  return output.join(eol);
}

export function isBrowserRtcSupported(): boolean {
  return typeof globalThis.RTCPeerConnection === "function";
}

export async function createBrowserRtcPeer(options: BrowserRtcPeerOptions = {}): Promise<RtcPeer> {
  const PeerCtor = options.PeerConnection ?? globalThis.RTCPeerConnection;
  if (typeof PeerCtor !== "function") {
    throw new Error("WebRTC is not supported in this browser.");
  }
  const stunUrl = options.stunUrl === undefined ? BROWSER_WEBRTC_STUN_URL : options.stunUrl;
  const gatheringTimeoutMs = Math.max(500, options.gatheringTimeoutMs ?? DEFAULT_GATHER_TIMEOUT_MS);
  const negotiationTimeoutMs = Math.max(
    1_000,
    options.negotiationTimeoutMs ?? DEFAULT_NEGOTIATION_TIMEOUT_MS,
  );

  const pc = new PeerCtor({
    iceServers: stunUrl ? [{ urls: stunUrl }] : [],
  });
  const channel = pc.createDataChannel("raylane.remote.v1", {
    negotiated: true,
    id: 0,
    ordered: true,
  });

  const lifetime = new AbortController();
  const { signal } = lifetime;
  let resolveOpen!: () => void;
  let rejectOpen!: (error: Error) => void;
  const openPromise = new Promise<void>((resolve, reject) => {
    resolveOpen = resolve;
    rejectOpen = reject;
  });
  void openPromise.catch(() => undefined);

  let deadline: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    if (signal.aborted) return;
    if (deadline !== undefined) {
      clearTimeout(deadline);
      deadline = undefined;
    }
    lifetime.abort();
    rejectOpen(new Error("WebRTC connection closed."));
    exchange.close();
    try {
      channel.close();
    } catch {
      // Ignore browser DataChannel close errors during teardown.
    }
    try {
      pc.close();
    } catch {
      // Ignore RTCPeerConnection close errors during teardown.
    }
  };
  deadline = setTimeout(close, negotiationTimeoutMs);

  const exchange = new RtcExchange(
    {
      get bufferedAmount() {
        return channel.bufferedAmount;
      },
      set bufferedAmountLowThreshold(value: number) {
        channel.bufferedAmountLowThreshold = value;
      },
      onDrain: (handle) => {
        channel.onbufferedamountlow = handle;
      },
      onMessage: (handle) => {
        channel.onmessage = (event) => handle(event.data);
      },
      send: (data) => channel.send(data),
    },
    undefined,
    close,
  );

  channel.onopen = () => {
    if (deadline !== undefined) {
      clearTimeout(deadline);
      deadline = undefined;
    }
    resolveOpen();
  };
  channel.onclose = close;
  channel.onerror = close;
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") {
      close();
    }
  };
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "closed") {
      close();
    }
  };

  const waitForGathering = async (): Promise<void> => {
    if (pc.iceGatheringState === "complete") return;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(gatherTimer);
        signal.removeEventListener("abort", onAbort);
        pc.onicegatheringstatechange = null;
        pc.onicecandidate = null;
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(gatherTimer);
        pc.onicegatheringstatechange = null;
        pc.onicecandidate = null;
        reject(new Error("WebRTC negotiation cancelled."));
      };
      const gatherTimer = setTimeout(done, gatheringTimeoutMs);
      signal.addEventListener("abort", onAbort, { once: true });
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") done();
      };
      pc.onicecandidate = (event) => {
        if (event.candidate === null) done();
      };
      if (signal.aborted) onAbort();
    });
  };

  return {
    closed: signal,
    open: openPromise,
    async offer() {
      signal.throwIfAborted();
      const offer = await pc.createOffer();
      signal.throwIfAborted();
      await pc.setLocalDescription(offer);
      await waitForGathering();
      signal.throwIfAborted();
      const rawSdp = pc.localDescription?.sdp ?? offer.sdp ?? "";
      return filterBrowserSdp(rawSdp, options);
    },
    async answer() {
      throw new Error("Browser WebRTC peer operates in client offer mode only.");
    },
    async accept(answerSdp) {
      signal.throwIfAborted();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      await openPromise;
    },
    request(route, wire, requestSignal) {
      return exchange.request(route, wire, AbortSignal.any([signal, requestSignal]));
    },
    close,
  };
}

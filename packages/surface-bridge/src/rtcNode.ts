// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- WebRTC negotiation is bounded independently of the gateway lifetime.
import * as NodeNet from "node:net";
import type { RTCPeerConnection } from "werift";
import { RtcExchange, type DirectGateway, type RtcPeer, type RtcPeerOptions } from "./rtc.ts";

export const WEBRTC_STUN_HOST = "stun.cloudflare.com";
const MAX_SDP = 32 * 1024;
const NEGOTIATION_TIMEOUT = 25_000;

export interface RtcNodeOptions extends RtcPeerOptions {
  readonly stunUrl?: string | null;
  readonly loopbackOnly?: boolean;
  readonly allowPeer?: (address: string) => boolean;
}

const excluded = new NodeNet.BlockList();
excluded.addSubnet("0.0.0.0", 8);
excluded.addSubnet("127.0.0.0", 8);
excluded.addSubnet("169.254.0.0", 16);
// RFC 2544 benchmark block used by Clash/Mihomo/Sing-box Fake-IP TUN adapters.
excluded.addSubnet("198.18.0.0", 15);
excluded.addSubnet("224.0.0.0", 3);
excluded.addAddress("::", "ipv6");
excluded.addAddress("::1", "ipv6");
excluded.addSubnet("fe80::", 10, "ipv6");
excluded.addSubnet("ff00::", 8, "ipv6");

// Private, intranet, CGNAT, and ULA blocks filtered out when LAN direct is disabled.
const privatePeers = new NodeNet.BlockList();
privatePeers.addSubnet("10.0.0.0", 8);
privatePeers.addSubnet("100.64.0.0", 10);
privatePeers.addSubnet("172.16.0.0", 12);
privatePeers.addSubnet("192.168.0.0", 16);
privatePeers.addSubnet("fc00::", 7, "ipv6");

// Fake-IP TUN and link-local/multicast adapters that must not originate WebRTC sockets.
const excludedLocalInterfaces = new NodeNet.BlockList();
excludedLocalInterfaces.addSubnet("169.254.0.0", 16);
excludedLocalInterfaces.addSubnet("198.18.0.0", 15);
excludedLocalInterfaces.addSubnet("224.0.0.0", 3);
excludedLocalInterfaces.addSubnet("fe80::", 10, "ipv6");
excludedLocalInterfaces.addSubnet("ff00::", 8, "ipv6");

function normalizeIp(address: string): string {
  const trimmed = address.trim().replace(/^\[|\]$/gu, "");
  return trimmed.toLowerCase().startsWith("::ffff:") ? trimmed.slice("::ffff:".length) : trimmed;
}

function isPrivatePeerAddress(address: string): boolean {
  const normalized = normalizeIp(address);
  const family = NodeNet.isIP(normalized);
  if (!family) return false;
  return privatePeers.check(normalized, family === 6 ? "ipv6" : "ipv4");
}

function isExcludedLocalAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = normalizeIp(address);
  const family = NodeNet.isIP(normalized);
  if (!family) return false;
  return excludedLocalInterfaces.check(normalized, family === 6 ? "ipv6" : "ipv4");
}

function usableLocalCandidate(
  address: string | undefined,
  relatedAddress: string | undefined,
  options: RtcNodeOptions = {},
): boolean {
  if (options.loopbackOnly) return true;
  return !isExcludedLocalAddress(address) && !isExcludedLocalAddress(relatedAddress);
}

export function usableCandidate(address: string, port: number, options: RtcNodeOptions = {}) {
  const normalized = normalizeIp(address);
  const family = NodeNet.isIP(normalized);
  if (!family || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  if (options.loopbackOnly) return normalized === "127.0.0.1";
  const ipType = family === 6 ? "ipv6" : "ipv4";
  if (excluded.check(normalized, ipType)) return false;
  if (options.allowPrivatePeers === false && privatePeers.check(normalized, ipType)) return false;
  return options.allowPeer?.(normalized) ?? true;
}

export function filterLocalSdp(sdp: string, options: RtcNodeOptions = {}): string {
  const eol = sdp.includes("\r\n") ? "\r\n" : "\n";
  const { allowPeer: _ignoreAllowPeer, ...candidateOptions } = options;
  const kept: string[] = [];
  for (const line of sdp.split(/\r?\n/u)) {
    if (!line.startsWith("a=candidate:")) {
      kept.push(line);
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
    if (!usableCandidate(address, port, candidateOptions)) continue;
    const raddrIndex = tokens.indexOf("raddr", 8);
    const raddr = raddrIndex !== -1 ? tokens[raddrIndex + 1] : undefined;
    if (!usableLocalCandidate(address, raddr, candidateOptions)) continue;
    if (options.allowPrivatePeers === false && raddr && isPrivatePeerAddress(raddr)) {
      const updated = [...tokens];
      const family = NodeNet.isIP(normalizeIp(address));
      updated[raddrIndex + 1] = family === 6 ? "::" : "0.0.0.0";
      const rportIndex = updated.indexOf("rport", raddrIndex + 2);
      if (rportIndex !== -1 && rportIndex + 1 < updated.length) {
        updated[rportIndex + 1] = "0";
      }
      kept.push(updated.join(" "));
      continue;
    }
    kept.push(line);
  }
  return kept.join(eol);
}

export function validateDataDescription(sdp: string): void {
  if (
    typeof sdp !== "string" ||
    sdp.length > MAX_SDP ||
    !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\r?$/mu.test(sdp) ||
    (sdp.match(/^m=/gmu) ?? []).length !== 1 ||
    !/^a=fingerprint:sha-256 (?:[a-f0-9]{2}:){31}[a-f0-9]{2}\r?$/imu.test(sdp) ||
    (sdp.match(/^a=fingerprint:/gmu) ?? []).length !== 1 ||
    (sdp.match(/^a=candidate:/gmu) ?? []).length > 48 ||
    !/^a=ice-ufrag:[A-Za-z0-9+/]{4,256}\r?$/mu.test(sdp) ||
    !/^a=ice-pwd:[A-Za-z0-9+/]{22,256}\r?$/mu.test(sdp)
  ) {
    throw new Error("Invalid WebRTC data channel description.");
  }
  const candidates = sdp.split(/\r?\n/u).filter((line) => line.startsWith("a=candidate:"));
  if (
    candidates.length === 0 ||
    candidates.some((line) => {
      const [, component, protocol, , address, port, marker, kind] = line.split(/\s+/u);
      return (
        component !== "1" ||
        protocol?.toLowerCase() !== "udp" ||
        !address ||
        !NodeNet.isIP(address) ||
        !port ||
        !/^\d{1,5}$/u.test(port) ||
        Number(port) > 65535 ||
        Number(port) < 1 ||
        marker !== "typ" ||
        (kind !== "host" && kind !== "srflx")
      );
    })
  )
    throw new Error("Invalid WebRTC ICE candidates.");
}

async function localSdp(pc: RTCPeerConnection, signal: AbortSignal, options: RtcNodeOptions) {
  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(new Error("WebRTC negotiation cancelled."));
      signal.addEventListener("abort", abort, { once: true });
      pc.iceGatheringStateChange.subscribe((state) => {
        if (state === "complete") {
          signal.removeEventListener("abort", abort);
          resolve();
        }
      });
      if (signal.aborted) abort();
    });
  }
  signal.throwIfAborted();
  const sdp = filterLocalSdp(pc.localDescription?.sdp ?? "", options);
  validateDataDescription(sdp);
  return sdp;
}

export async function createNodeRtcPeer(
  host?: DirectGateway,
  options: RtcNodeOptions = {},
): Promise<RtcPeer> {
  const { RTCPeerConnection } = await import("werift");
  const { stunUrl = `stun:${WEBRTC_STUN_HOST}:3478`, loopbackOnly } = options;
  const pc = new RTCPeerConnection({
    iceUseDefaultStunServer: false,
    iceServers: !loopbackOnly && stunUrl ? [{ urls: stunUrl }] : [],
    iceUseTcp: false,
    iceUseLinkLocalAddress: false,
    iceFilterCandidatePair: ({ localCandidate, remoteCandidate }) =>
      remoteCandidate.transport.toLowerCase() === "udp" &&
      usableCandidate(remoteCandidate.host, remoteCandidate.port, options) &&
      usableLocalCandidate(localCandidate.host, localCandidate.relatedAddress, options),
    iceFilterStunResponse: (_message, [address, port], protocol) =>
      usableCandidate(address, port, options) &&
      usableLocalCandidate(
        protocol.localCandidate?.host,
        protocol.localCandidate?.relatedAddress,
        options,
      ),
    ...(loopbackOnly ? { iceInterfaceAddresses: { udp4: "127.0.0.1" }, iceUseIpv6: false } : {}),
  });
  const channel = pc.createDataChannel("cobyte.remote.v1", {
    negotiated: true,
    id: 0,
    ordered: true,
  });
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const opened = Promise.withResolvers<void>();
  void opened.promise.catch(() => undefined);
  const close = () => {
    if (signal.aborted) return;
    clearTimeout(deadline);
    lifetime.abort();
    opened.reject(new Error("WebRTC negotiation ended."));
    exchange.close();
    void pc.close().catch(() => undefined);
  };
  const deadline = setTimeout(close, NEGOTIATION_TIMEOUT);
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
        channel.onMessage.subscribe(handle);
      },
      send: (data) => channel.send(data),
    },
    host,
    close,
  );
  channel.onopen = () => {
    clearTimeout(deadline);
    opened.resolve();
  };
  channel.onclose = close;
  channel.onerror = close;
  pc.connectionStateChange.subscribe((state) => {
    if (state === "closed" || state === "failed") close();
  });
  return {
    closed: signal,
    open: opened.promise,
    async offer() {
      signal.throwIfAborted();
      const offer = await pc.createOffer();
      signal.throwIfAborted();
      await pc.setLocalDescription(offer);
      return localSdp(pc, signal, options);
    },
    async answer(sdp) {
      signal.throwIfAborted();
      validateDataDescription(sdp);
      await pc.setRemoteDescription({ type: "offer", sdp });
      signal.throwIfAborted();
      const answer = await pc.createAnswer();
      signal.throwIfAborted();
      await pc.setLocalDescription(answer);
      return localSdp(pc, signal, options);
    },
    async accept(sdp) {
      signal.throwIfAborted();
      validateDataDescription(sdp);
      await pc.setRemoteDescription({ type: "answer", sdp });
      await opened.promise;
    },
    request: (route, wire, abort) => exchange.request(route, wire, abort),
    close,
  };
}

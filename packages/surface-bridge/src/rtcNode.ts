// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- WebRTC negotiation is bounded independently of the gateway lifetime.
import * as NodeNet from "node:net";
import type { RTCPeerConnection } from "werift";
import { RtcExchange, type DirectGateway, type RtcPeer } from "./rtc.ts";

export const WEBRTC_STUN_HOST = "stun.cloudflare.com";
const MAX_SDP = 32 * 1024;
const NEGOTIATION_TIMEOUT = 25_000;

export interface RtcNodeOptions {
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

export function usableCandidate(address: string, port: number, options: RtcNodeOptions = {}) {
  const normalized = address.toLowerCase().startsWith("::ffff:")
    ? address.slice("::ffff:".length)
    : address;
  const family = NodeNet.isIP(normalized);
  if (!family || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  if (options.loopbackOnly) return normalized === "127.0.0.1";
  if (excluded.check(normalized, family === 6 ? "ipv6" : "ipv4")) return false;
  return options.allowPeer?.(normalized) ?? true;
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

async function localSdp(pc: RTCPeerConnection, signal: AbortSignal) {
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
  const sdp = pc.localDescription?.sdp ?? "";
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
    iceFilterCandidatePair: ({ remoteCandidate }) =>
      remoteCandidate.transport.toLowerCase() === "udp" &&
      usableCandidate(remoteCandidate.host, remoteCandidate.port, options),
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
      return localSdp(pc, signal);
    },
    async answer(sdp) {
      signal.throwIfAborted();
      validateDataDescription(sdp);
      await pc.setRemoteDescription({ type: "offer", sdp });
      signal.throwIfAborted();
      const answer = await pc.createAnswer();
      signal.throwIfAborted();
      await pc.setLocalDescription(answer);
      return localSdp(pc, signal);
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

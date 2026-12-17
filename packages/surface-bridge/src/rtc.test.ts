import { describe, it, expect, vi } from "vite-plus/test";
import { RtcExchange, type RtcChannel } from "./rtc.ts";
import { filterLocalSdp, usableCandidate, validateDataDescription } from "./rtcNode.ts";

function createChannel() {
  let receive: (message: unknown) => void = () => {};
  const send = vi.fn<(data: string) => void>();
  const channel: RtcChannel = {
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send,
    onMessage: (handler) => {
      receive = handler;
    },
    onDrain: () => {},
  };
  return { channel, send, receive: (message: unknown) => receive(message) };
}

describe("WebRTC remote transport", () => {
  it("only accepts a single data channel description with bounded literal UDP candidates", () => {
    const candidate = "a=candidate:1 1 udp 2122317823 192.0.2.4 53003 typ host\r\n";
    const sdp = [
      "v=0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "a=ice-ufrag:abcd",
      "a=ice-pwd:" + "a".repeat(24),
      "a=fingerprint:sha-256 " + Array.from({ length: 32 }, () => "A0").join(":"),
      candidate,
    ].join("\r\n");
    expect(() => validateDataDescription(sdp)).not.toThrow();
    expect(usableCandidate("58.34.7.66", 55000)).toBe(true);
    expect(usableCandidate("198.18.0.1", 55000)).toBe(false);
    expect(usableCandidate("198.19.255.254", 55000)).toBe(false);
    expect(usableCandidate("::ffff:198.18.0.1", 55000)).toBe(false);
    for (const privateIp of [
      "10.27.134.94",
      "100.64.1.2",
      "172.16.0.5",
      "192.168.1.8",
      "fd53:414e:4746:4f52::1",
      "::ffff:10.27.16.155",
    ]) {
      expect(usableCandidate(privateIp, 55000)).toBe(true);
      expect(usableCandidate(privateIp, 55000, { allowPrivatePeers: false })).toBe(false);
    }
    expect(usableCandidate("58.34.7.66", 55000, { allowPrivatePeers: false })).toBe(true);
    expect(usableCandidate("2409:8a1e:9870:dd10::1b01", 55000, { allowPrivatePeers: false })).toBe(
      true,
    );
    expect(
      usableCandidate("127.0.0.1", 55000, { loopbackOnly: true, allowPrivatePeers: false }),
    ).toBe(true);
    for (const invalid of [
      sdp + "m=audio 9 RTP/AVP 0\r\n",
      sdp.replace("sha-256", "sha-1"),
      sdp.replace("192.0.2.4", "dns.example"),
      sdp.replace("udp", "tcp"),
      sdp.replace("53003", "70000"),
      sdp.replace(candidate, ""),
      sdp + candidate.repeat(48),
      sdp + "a".repeat(32768),
    ])
      expect(() => validateDataDescription(invalid)).toThrow();
  });

  it("rejects malformed or interleaved fragments and settles in-flight requests on close", async () => {
    for (const invalid of [
      new Uint8Array(2),
      "+abc",
      ".[]",
      '.[-1,"reply",{}]',
      "." + "X".repeat(12289),
    ]) {
      const { channel, receive } = createChannel();
      const fail = vi.fn();
      const transport = new RtcExchange(channel, undefined, fail);
      const pending = transport.request("exchange", {}, new AbortController().signal);
      receive(invalid);
      expect(fail).toHaveBeenCalledOnce();
      transport.close();
      await expect(pending).rejects.toThrow("closed");
    }
  });

  it("drops cancelled writes that are still waiting for channel capacity", async () => {
    const { channel, send } = createChannel();
    const blocked = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    let buffered = 1024 * 1024;
    let drain: () => void = () => {};
    const fail = vi.fn();
    const transport = new RtcExchange(
      {
        ...channel,
        get bufferedAmount() {
          blocked.resolve();
          return buffered;
        },
        onDrain: (fn) => {
          drain = fn;
        },
        send: (frame) => {
          send(frame);
          if (frame === '.[1,"cancel",null]') cancelled.resolve();
        },
      },
      undefined,
      fail,
    );
    const controller = new AbortController();
    const pending = transport.request("exchange", { synthetic: true }, controller.signal);
    await blocked.promise;
    controller.abort();
    buffered = 0;
    drain();
    await expect(pending).rejects.toThrow();
    await cancelled.promise;
    expect(send).toHaveBeenCalledExactlyOnceWith('.[1,"cancel",null]');
    transport.close();
    expect(fail).not.toHaveBeenCalled();
  });

  it("bounds pending RPCs and cleans up a cancelled stream independently", async () => {
    const { channel, receive } = createChannel();
    const fail = vi.fn();
    const transport = new RtcExchange(channel, undefined, fail);
    const abort = new AbortController();
    const stream = transport.request("events", {}, abort.signal);
    receive('.[1,"start",null]');
    const reader = (await stream).body!.getReader();
    const next = reader.read();
    abort.abort();
    await expect(next).rejects.toThrow();
    receive('.[1,"end",null]');
    const signal = new AbortController().signal;
    const requests = Array.from({ length: 12 }, () => transport.request("exchange", {}, signal));
    expect(() => transport.request("exchange", {}, signal)).toThrow("unavailable");
    transport.close();
    const results = await Promise.allSettled(requests);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
  });

  it("propagates cancellation to the host stream without closing the channel", async () => {
    const { channel, receive } = createChannel();
    const fail = vi.fn();
    const started = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<void>();
    const transport = new RtcExchange(
      channel,
      {
        exchange: async () => undefined,
        events: async (_wire, signal) =>
          (async function* () {
            yield { seq: 1 };
            started.resolve();
            if (!signal.aborted)
              await new Promise<void>((resolve) =>
                signal.addEventListener("abort", () => resolve(), { once: true }),
              );
            ended.resolve();
          })(),
      },
      fail,
    );
    receive('.[1,"events",{}]');
    await started.promise;
    receive('.[1,"cancel",null]');
    await ended.promise;
    expect(fail).not.toHaveBeenCalled();
    transport.close();
  });

  it("strips private and Fake-IP TUN candidates and redacts private raddr in local SDP when LAN direct is disabled", () => {
    const base = [
      "v=0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "a=ice-ufrag:abcd",
      "a=ice-pwd:" + "a".repeat(24),
      "a=fingerprint:sha-256 " + Array.from({ length: 32 }, () => "A0").join(":"),
    ];
    const sdp = [
      ...base,
      "a=candidate:1 1 udp 2122317823 10.27.16.155 53118 typ host generation 0 ufrag abcd",
      "a=candidate:2 1 udp 2130706431 198.18.0.1 53119 typ host generation 0 ufrag abcd",
      "a=candidate:3 1 udp 2122317823 192.168.1.8 53120 typ host generation 0 ufrag abcd",
      "a=candidate:4 1 udp 2122317823 fd53:414e:4746:4f52::1 53121 typ host generation 0 ufrag abcd",
      "a=candidate:5 1 udp 1679818751 43.173.103.168 39503 typ srflx raddr 198.18.0.1 rport 53119 generation 0 ufrag abcd",
      "a=candidate:6 1 udp 1679818751 58.34.7.66 53118 typ srflx raddr 10.27.16.155 rport 53118 generation 0 ufrag abcd",
      "a=candidate:7 1 udp 1679818751 183.192.21.67 10287 typ srflx raddr 0.0.0.0 rport 54949 generation 0 ufrag abcd",
    ].join("\r\n");

    const publicOnly = filterLocalSdp(sdp, {
      allowPrivatePeers: false,
      allowPeer: () => false,
    });
    expect(() => validateDataDescription(publicOnly)).not.toThrow();
    expect(publicOnly).not.toContain("10.27.16.155");
    expect(publicOnly).not.toContain("198.18.0.1");
    expect(publicOnly).not.toContain("192.168.1.8");
    expect(publicOnly).not.toContain("fd53:");
    expect(publicOnly).not.toContain("43.173.103.168");
    expect(publicOnly).toContain("58.34.7.66 53118 typ srflx raddr 0.0.0.0 rport 0");
    expect(publicOnly).toContain("183.192.21.67 10287 typ srflx raddr 0.0.0.0 rport 0");
    expect(publicOnly).not.toContain("54949");

    const lanAllowed = filterLocalSdp(sdp, { allowPrivatePeers: true });
    expect(() => validateDataDescription(lanAllowed)).not.toThrow();
    expect(lanAllowed).toContain("192.168.1.8 53120 typ host");
    expect(lanAllowed).not.toContain("198.18.0.1");
    expect(lanAllowed).not.toContain("43.173.103.168");

    const privateOnlySdp = [
      ...base,
      "a=candidate:1 1 udp 2122317823 192.168.1.8 53120 typ host",
    ].join("\r\n");
    expect(() =>
      validateDataDescription(filterLocalSdp(privateOnlySdp, { allowPrivatePeers: false })),
    ).toThrow("Invalid WebRTC ICE candidates.");
  });
});

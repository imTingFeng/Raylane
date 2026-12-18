import { describe, expect, it } from "vite-plus/test";
import { base64url } from "./remote.ts";
import { RtcExchange, type RtcChannel } from "./rtc.ts";
import { createBrowserRtcPeer, filterBrowserSdp } from "./rtcBrowser.ts";
import { validateDataDescription } from "./rtcNode.ts";
import { decodeRemoteReply } from "./transport.ts";

const SAMPLE_BROWSER_SDP = [
  "v=0",
  "o=- 12345 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=ice-ufrag:abcd1234",
  "a=ice-pwd:abcdefghijklmnopqrstuvwx",
  "a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99",
  "a=setup:actpass",
  "a=mid:0",
  "a=sctp-port:5000",
  // mDNS .local candidate (must be stripped for host validateDataDescription)
  "a=candidate:1 1 udp 2122260223 12345678-1234-1234-1234-1234567890ab.local 54321 typ host",
  // TCP candidate (must be stripped)
  "a=candidate:2 1 tcp 1518280447 58.34.7.66 9 typ host tcptype active",
  // RFC 2544 Fake-IP TUN candidate (must be stripped)
  "a=candidate:3 1 udp 2122260223 198.18.0.1 45678 typ host",
  // Private LAN candidate
  "a=candidate:4 1 udp 2122260223 192.168.1.50 51234 typ host",
  // Public srflx candidate with private raddr/rport
  "a=candidate:5 1 udp 1686052607 58.34.7.66 50493 typ srflx raddr 192.168.1.50 rport 51234",
  // Relay candidate (must be stripped)
  "a=candidate:6 1 udp 41885439 1.2.3.4 3478 typ relay raddr 58.34.7.66 rport 50493",
  "",
].join("\r\n");

describe("filterBrowserSdp", () => {
  it("strips mDNS .local, TCP, Fake-IP, and relay candidates and passes host validateDataDescription", () => {
    const filtered = filterBrowserSdp(SAMPLE_BROWSER_SDP, { allowPrivatePeers: true });
    expect(filtered).not.toContain(".local");
    expect(filtered).not.toContain(" tcp ");
    expect(filtered).not.toContain("198.18.0.1");
    expect(filtered).not.toContain("typ relay");
    expect(filtered).toContain("58.34.7.66 50493 typ srflx");
    expect(filtered).toContain("192.168.1.50 51234 typ host");
    // Host rtcNode validator must accept the browser SDP verbatim.
    expect(() => validateDataDescription(filtered)).not.toThrow();
  });

  it("drops private candidates and redacts raddr/rport when allowPrivatePeers is false", () => {
    const filtered = filterBrowserSdp(SAMPLE_BROWSER_SDP, { allowPrivatePeers: false });
    expect(filtered).not.toContain("192.168.1.50");
    expect(filtered).toContain("58.34.7.66 50493 typ srflx raddr 0.0.0.0 rport 0");
    expect(() => validateDataDescription(filtered)).not.toThrow();
  });

  it("retains a public srflx candidate with an already masked related address", () => {
    const masked = SAMPLE_BROWSER_SDP.replace(
      "raddr 192.168.1.50 rport 51234",
      "raddr 0.0.0.0 rport 0",
    );
    const filtered = filterBrowserSdp(masked, { allowPrivatePeers: false });
    expect(filtered).toContain("58.34.7.66 50493 typ srflx raddr 0.0.0.0 rport 0");
    expect(filtered).not.toContain("192.168.");
    expect(() => validateDataDescription(filtered)).not.toThrow();
    expect(() =>
      filterBrowserSdp(masked.replace("rport 0", "rport 1234"), { allowPrivatePeers: false }),
    ).toThrow();
  });

  it("throws when no usable candidates remain", () => {
    const onlyMdns = SAMPLE_BROWSER_SDP.split("\r\n")
      .filter((line) => !line.includes("58.34.7.66") && !line.includes("192.168.1.50"))
      .join("\r\n");
    expect(() => filterBrowserSdp(onlyMdns)).toThrow("No usable WebRTC ICE candidates gathered.");
  });
});

describe("createBrowserRtcPeer", () => {
  it("negotiates a DataChannel, exchanges encrypted envelopes, and streams SSE events with clean close", async () => {
    let hostOnMessage: ((data: unknown) => void) | undefined;
    let clientChannel: {
      bufferedAmount: number;
      bufferedAmountLowThreshold: number;
      onopen: (() => void) | null;
      onclose: (() => void) | null;
      onerror: (() => void) | null;
      onbufferedamountlow: (() => void) | null;
      onmessage: ((event: { data: unknown }) => void) | null;
      send: (data: string) => void;
      close: () => void;
    };

    const hostChannel: RtcChannel = {
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      onDrain: () => undefined,
      onMessage: (handle) => {
        hostOnMessage = handle;
      },
      send: (data) => {
        queueMicrotask(() => clientChannel.onmessage?.({ data }));
      },
    };

    const fakeReply = {
      iv: base64url(new Uint8Array(12).fill(7)),
      body: base64url(new Uint8Array(24).fill(9)),
    };
    const hostExchange = new RtcExchange(
      hostChannel,
      {
        exchange: async () => fakeReply,
        events: async () =>
          (async function* () {
            yield { seq: 1 };
            yield { seq: 2 };
          })(),
      },
      () => undefined,
    );

    class FakeRTCPeerConnection {
      iceGatheringState: RTCIceGatheringState = "new";
      connectionState: RTCPeerConnectionState = "new";
      iceConnectionState: RTCIceConnectionState = "new";
      localDescription: RTCSessionDescriptionInit | null = null;
      onicegatheringstatechange: (() => void) | null = null;
      onicecandidate: ((event: { candidate: null }) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      oniceconnectionstatechange: (() => void) | null = null;

      createDataChannel() {
        clientChannel = {
          bufferedAmount: 0,
          bufferedAmountLowThreshold: 0,
          onopen: null,
          onclose: null,
          onerror: null,
          onbufferedamountlow: null,
          onmessage: null,
          send: (data) => {
            queueMicrotask(() => hostOnMessage?.(data));
          },
          close: () => {
            clientChannel.onclose?.();
          },
        };
        return clientChannel as unknown as RTCDataChannel;
      }

      async createOffer(): Promise<RTCSessionDescriptionInit> {
        return { type: "offer", sdp: SAMPLE_BROWSER_SDP };
      }

      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc;
        queueMicrotask(() => {
          this.iceGatheringState = "complete";
          this.onicegatheringstatechange?.();
        });
      }

      async setRemoteDescription() {
        queueMicrotask(() => {
          this.connectionState = "connected";
          this.iceConnectionState = "connected";
          clientChannel.onopen?.();
        });
      }

      close() {
        this.connectionState = "closed";
      }
    }

    const peer = await createBrowserRtcPeer({
      PeerConnection: FakeRTCPeerConnection as unknown as typeof RTCPeerConnection,
      allowPrivatePeers: true,
    });
    const offerSdp = await peer.offer();
    expect(() => validateDataDescription(offerSdp)).not.toThrow();

    await peer.accept(offerSdp);

    const exchangeRes = await peer.request(
      "exchange",
      { op: "hb", payload: "sealed" },
      AbortSignal.timeout(5_000),
    );
    expect(exchangeRes.ok).toBe(true);
    const reply = decodeRemoteReply(new Uint8Array(await exchangeRes.arrayBuffer()));
    expect(reply).toEqual(fakeReply);

    const streamRes = await peer.request(
      "events",
      { op: "stream.thread" },
      AbortSignal.timeout(5_000),
    );
    expect(streamRes.ok).toBe(true);
    const sseText = await streamRes.text();
    expect(sseText).toContain('data: {"seq":1}');
    expect(sseText).toContain('data: {"seq":2}');

    peer.close();
    hostExchange.close();
    expect(peer.closed.aborted).toBe(true);
  });
});

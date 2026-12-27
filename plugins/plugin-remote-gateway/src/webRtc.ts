import type {
  DirectGateway,
  RtcFactory,
  RtcPeer,
  RtcPeerOptions,
} from "@raylane/surface-bridge/rtc";

export interface GatewayWebRtcAdapter {
  readonly isEnabled: () => boolean | Promise<boolean>;
  readonly createPeer: RtcFactory;
}

interface Session {
  peer?: RtcPeer;
  close: () => void;
}

// A replaced or revoked device must never finish an older asynchronous negotiation.
export class WebRtcSessions {
  private readonly sessions = new Map<string, Session>();

  clear() {
    for (const entry of this.sessions.values()) entry.close();
  }

  async answer(
    adapter: GatewayWebRtcAdapter,
    deviceId: string,
    signal: AbortSignal,
    sdp: string,
    host: DirectGateway,
    peerOptions?: RtcPeerOptions,
  ): Promise<string> {
    signal.throwIfAborted();
    this.sessions.get(deviceId)?.close();
    const entry: Session = {
      close: () => {
        if (this.sessions.get(deviceId) !== entry) return;
        this.sessions.delete(deviceId);
        signal.removeEventListener("abort", entry.close);
        entry.peer?.close();
      },
    };
    this.sessions.set(deviceId, entry);
    signal.addEventListener("abort", entry.close, { once: true });
    try {
      const ensureActive = async () => {
        if (!(await adapter.isEnabled()) || this.sessions.get(deviceId) !== entry) {
          entry.close();
          throw new Error("WebRTC session is no longer authorized.");
        }
      };
      const peer = await adapter.createPeer(
        {
          exchange: async (wire) => {
            await ensureActive();
            return host.exchange(wire);
          },
          events: async (wire, abort) => {
            await ensureActive();
            return host.events(wire, abort);
          },
        },
        peerOptions,
      );
      if (this.sessions.get(deviceId) !== entry) {
        peer.close();
        throw new Error("WebRTC negotiation superseded.");
      }
      entry.peer = peer;
      peer.closed.addEventListener("abort", entry.close, { once: true });
      const answer = await peer.answer(sdp);
      await ensureActive();
      peer.closed.throwIfAborted();
      return answer;
    } catch (error) {
      entry.close();
      throw error;
    }
  }
}

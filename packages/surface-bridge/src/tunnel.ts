// @effect-diagnostics -- Zero-dependency E2EE multiplexed byte-stream tunnel types and validation shared across host and client.

export const TUNNEL_PROTOCOL_VERSION = 1;
export const TUNNEL_MAX_FRAME_BYTES = 32 * 1024;
export const TUNNEL_MAX_BATCH_BYTES = 192 * 1024;
export const TUNNEL_MAX_BATCH_FRAMES = 128;
export const TUNNEL_MAX_STREAMS = 64;
export const TUNNEL_INITIAL_STREAM_WINDOW = 256 * 1024;
export const TUNNEL_MAX_REPLAY_BYTES = 4 * 1024 * 1024;
export const TUNNEL_MAX_REPLAY_FRAMES = 2048;

export type TunnelUpFrame =
  | { readonly op: "open"; readonly streamId: number }
  | { readonly op: "data"; readonly streamId: number; readonly b64: string }
  | { readonly op: "eof"; readonly streamId: number }
  | { readonly op: "close"; readonly streamId: number };

export interface TunnelPushParams {
  readonly tunnelSessionId: string;
  readonly pushSeq: number;
  readonly ackSeq: number;
  readonly credits?: ReadonlyArray<readonly [number, number]>;
  readonly frames: ReadonlyArray<TunnelUpFrame>;
}

export interface TunnelPushReply {
  readonly ok: true;
  readonly duplicate?: boolean;
  readonly appliedPushSeq: number;
}

export interface TunnelStreamParams {
  readonly tunnelSessionId: string;
  readonly afterSeq: number;
}

export type TunnelDownFrame =
  | { readonly seq: 0; readonly kind: "ready"; readonly tunnelSessionId: string }
  | { readonly seq: number; readonly kind: "data"; readonly streamId: number; readonly b64: string }
  | { readonly seq: number; readonly kind: "eof"; readonly streamId: number }
  | {
      readonly seq: number;
      readonly kind: "close";
      readonly streamId: number;
      readonly reason?: string;
    }
  | { readonly seq: 0; readonly kind: "reset"; readonly reason: string };

export interface TunnelBootstrapReply {
  readonly credential: string;
  readonly expiresAt: string;
  readonly environmentId: string;
  readonly label: string;
  readonly serverVersion?: string;
}

const TUNNEL_SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/u;

export function isValidTunnelSessionId(value: unknown): value is string {
  return typeof value === "string" && TUNNEL_SESSION_ID_PATTERN.test(value);
}

export function isValidTunnelStreamId(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 0x7fffffff
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function base64ToBytes(encoded: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(encoded, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

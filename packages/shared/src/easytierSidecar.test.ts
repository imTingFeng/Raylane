import { describe, expect, it } from "vite-plus/test";

import {
  deriveEasyTierClientIpv4,
  deriveEasyTierHostIpv4,
  deriveEasyTierSignalingPeers,
  deriveEasyTierSubnetOctet,
  generateEasyTierMeshCredentials,
  isPublicSignalingIpv4,
  isValidEasyTierMeshCredentials,
  sanitizeEasyTierPeerUri,
} from "./easytierSidecar.ts";

describe("easytierSidecar", () => {
  it("generates valid 256-bit mesh credentials and deterministic non-colliding virtual IPv4s", () => {
    const creds = generateEasyTierMeshCredentials();
    expect(isValidEasyTierMeshCredentials(creds)).toBe(true);
    expect(creds.networkName).toMatch(/^cobyte-[0-9a-f]{16}$/u);
    expect(creds.networkSecret.length).toBeGreaterThanOrEqual(40);

    const subnet = deriveEasyTierSubnetOctet(creds.networkName);
    expect(subnet).toBeGreaterThanOrEqual(20);
    expect(subnet).toBeLessThan(250);

    const hostIp = deriveEasyTierHostIpv4(creds.networkName);
    const clientIpA = deriveEasyTierClientIpv4(creds.networkName, "device-alpha");
    const clientIpB = deriveEasyTierClientIpv4(creds.networkName, "device-beta");
    expect(hostIp).toBe(`10.144.${subnet}.1`);
    expect(clientIpA).toMatch(new RegExp(`^10\\.144\\.${subnet}\\.\\d+$`, "u"));
    expect(clientIpA).not.toBe(hostIp);
    expect(clientIpB).not.toBe(hostIp);
  });

  it("derives SNI-resilient IPv4 ws:80 and wss:/_easytier signaling peers from public relay URLs", async () => {
    const httpsPeers = await deriveEasyTierSignalingPeers({
      relayUrl: "https://relay.example.com",
      envPeers: "",
      lookupIpv4: async () => ["203.0.113.42", "198.18.0.2", "127.0.0.1"],
    });
    expect(httpsPeers).toEqual(["ws://203.0.113.42:80", "wss://relay.example.com:443/_easytier"]);

    const wssPeers = await deriveEasyTierSignalingPeers({
      relayUrl: "wss://relay.example.com",
      envPeers: "",
      lookupIpv4: async () => ["203.0.113.42"],
    });
    expect(wssPeers).toEqual(["ws://203.0.113.42:80", "wss://relay.example.com:443/_easytier"]);
  });

  it("skips loopback and RFC1918 relay URLs unless explicit envPeers are supplied", async () => {
    expect(
      await deriveEasyTierSignalingPeers({
        relayUrl: "http://127.0.0.1:8787",
        envPeers: "",
      }),
    ).toEqual([]);

    expect(
      await deriveEasyTierSignalingPeers({
        relayUrl: "http://192.168.1.10:8787",
        envPeers: "ws://203.0.113.10:80",
      }),
    ).toEqual(["ws://203.0.113.10:80"]);
  });

  it("rejects non-public IPv4s and credential-bearing peer URIs", () => {
    expect(isPublicSignalingIpv4("203.0.113.1")).toBe(true);
    expect(isPublicSignalingIpv4("127.0.0.1")).toBe(false);
    expect(isPublicSignalingIpv4("10.144.144.1")).toBe(false);
    expect(isPublicSignalingIpv4("100.64.0.1")).toBe(false);
    expect(isPublicSignalingIpv4("198.18.0.1")).toBe(false);

    expect(sanitizeEasyTierPeerUri("ws://203.0.113.1:80")).toBe("ws://203.0.113.1:80");
    expect(sanitizeEasyTierPeerUri("wss://relay.example.com/_easytier")).toBe(
      "wss://relay.example.com:443/_easytier",
    );
    expect(sanitizeEasyTierPeerUri("ws://user:pass@203.0.113.1:80")).toBeNull();
    expect(sanitizeEasyTierPeerUri("http://203.0.113.1:80")).toBeNull();
  });
});

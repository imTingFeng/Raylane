// @effect-diagnostics nodeBuiltinImport:off -- Tests local EasyTier TOML parsing and loopback rpc_portal probe.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  discoverActiveEasyTierHostIpv4s,
  discoverActiveEasyTierPortForwards,
  easyTierWhitelistAllowsPort,
  parseEasyTierConfigToml,
} from "./easytierConfig.ts";

describe("easytierConfig", () => {
  it("parses host ipv4, rpc_portal, tcp_whitelist, and client port_forward blocks without reading secrets", () => {
    const toml = `
instance_name = "home-7000k"
ipv4 = "10.144.144.1/24" # virtual IP
rpc_portal = "127.0.0.1:15888"
tcp_whitelist = ["3773", "8000-8010"]

[network_identity]
network_name = "example"
network_secret = "do-not-expose"

[[port_forward]]
proto = "tcp"
bind_addr = "127.0.0.1:13773"
dst_addr = "10.144.144.1:3773"
`;
    const parsed = parseEasyTierConfigToml(toml);
    expect(parsed).toEqual({
      ipv4Address: "10.144.144.1",
      rpcPortalHost: "127.0.0.1",
      rpcPortalPort: 15888,
      tcpWhitelist: ["3773", "8000-8010"],
      portForwards: [
        {
          proto: "tcp",
          bindAddr: "127.0.0.1:13773",
          dstAddr: "10.144.144.1:3773",
        },
      ],
    });
    expect(easyTierWhitelistAllowsPort(parsed.tcpWhitelist, 3773)).toBe(true);
    expect(easyTierWhitelistAllowsPort(parsed.tcpWhitelist, 8005)).toBe(true);
    expect(easyTierWhitelistAllowsPort(parsed.tcpWhitelist, 54321)).toBe(false);
    expect(easyTierWhitelistAllowsPort(null, 3773)).toBe(true);
    expect(easyTierWhitelistAllowsPort([], 3773)).toBe(false);
  });

  it("discovers host virtual IPv4 and client port_forward rules only while local rpc_portal is listening", async () => {
    const server = NodeNet.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as NodeNet.AddressInfo).port;
    const tmpDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "cobyte-et-test-"));
    const cfgPath = NodePath.join(tmpDir, "easytier.toml");

    try {
      await NodeFSP.writeFile(
        cfgPath,
        [
          `ipv4 = "10.144.144.1/24"`,
          `rpc_portal = "127.0.0.1:${port}"`,
          `tcp_whitelist = ["3773"]`,
          `[[port_forward]]`,
          `proto = "tcp"`,
          `bind_addr = "0.0.0.0:13773"`,
          `dst_addr = "10.144.144.1:3773"`,
        ].join("\n"),
        "utf8",
      );

      expect(await discoverActiveEasyTierHostIpv4s(3773, cfgPath)).toEqual(["10.144.144.1"]);
      expect(await discoverActiveEasyTierHostIpv4s(9999, cfgPath)).toEqual([]);
      expect(await discoverActiveEasyTierPortForwards(cfgPath)).toEqual([
        { localOrigin: "http://127.0.0.1:13773", targetHostPort: "10.144.144.1:3773" },
      ]);

      await new Promise<void>((resolve) => server.close(() => resolve()));
      expect(await discoverActiveEasyTierHostIpv4s(3773, cfgPath)).toEqual([]);
      expect(await discoverActiveEasyTierPortForwards(cfgPath)).toEqual([]);
    } finally {
      server.close();
      await NodeFSP.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

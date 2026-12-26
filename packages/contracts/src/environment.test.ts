import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ExecutionEnvironmentDescriptor } from "./environment.ts";
import { ServerRuntimeRecord } from "./serverRuntime.ts";

const decodeDescriptor = Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor);
const encodeDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor);

const descriptor = {
  environmentId: "environment-1",
  label: "Local",
  platform: { os: "darwin", arch: "arm64" },
  serverVersion: "0.0.32",
  capabilities: { repositoryIdentity: true },
} as const;

describe("ExecutionEnvironmentDescriptor", () => {
  it("preserves older descriptors and distinguishes launchers without implying ownership", () => {
    expect(decodeDescriptor(descriptor)).toEqual(descriptor);
    for (const runtimeMode of ["standalone", "service", "desktop-managed"]) {
      const value = { ...descriptor, runtimeMode, minV2ClientVersion: "2.0.0" };
      expect(decodeDescriptor(value)).toEqual(value);
    }
    expect(() => decodeDescriptor({ ...descriptor, runtimeMode: "remote" })).toThrow();
  });

  it("retains old discovery records and projects only public fields", () => {
    const decode = Schema.decodeUnknownSync(ServerRuntimeRecord);
    const legacy = {
      version: 1,
      pid: 20,
      port: 3773,
      origin: "http://127.0.0.1:3773",
      startedAt: "2026-01-01T00:00:00Z",
      ownerId: "owner",
      serviceManaged: true,
    };
    expect(decode(legacy)).toEqual(legacy);
    const current = {
      ...legacy,
      runtimeMode: "service",
      environmentId: descriptor.environmentId,
      orchestrationProtocolVersion: 1,
    };
    expect(decode({ ...current, desktopBootstrapToken: "sentinel" })).toEqual(current);
  });

  it("decodes old, recognized and future manual installation descriptors", () => {
    expect(decodeDescriptor(descriptor).capabilities.serverInstallation).toBeUndefined();
    for (const installation of [
      { kind: "npx" },
      { kind: "npm-global", prefix: "/opt/node" },
      { kind: "raylane-launcher", launcher: "/opt/bin/raylane", baseDir: "/data/raylane" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toEqual(installation);
    }
    const spaced = {
      kind: "raylane-launcher",
      launcher: "/opt/bin/raylane ",
      baseDir: " /data/raylane ",
    };
    expect(
      decodeDescriptor({
        ...descriptor,
        capabilities: { ...descriptor.capabilities, serverInstallation: spaced },
      }).capabilities.serverInstallation,
    ).toEqual(spaced);
    const oldTag = { kind: "t3-launcher", launcher: "/opt/bin/raylane", baseDir: "/data/raylane" };
    const compatible = decodeDescriptor({
      ...descriptor,
      capabilities: { ...descriptor.capabilities, serverInstallation: oldTag },
    });
    const normalized = { ...oldTag, kind: "raylane-launcher" };
    expect(compatible.capabilities.serverInstallation).toEqual(normalized);
    expect(encodeDescriptor(compatible).capabilities.serverInstallation).toEqual(normalized);
    for (const installation of [
      { kind: "t3-launcher", launcher: "/opt/bin/t3", baseDir: "/data/t3" },
      { kind: "future-manager" },
      { kind: "npm-global" },
      { kind: "raylane-launcher", launcher: "raylane" },
    ]) {
      expect(
        decodeDescriptor({
          ...descriptor,
          capabilities: { ...descriptor.capabilities, serverInstallation: installation },
        }).capabilities.serverInstallation,
      ).toBeUndefined();
    }
  });
});

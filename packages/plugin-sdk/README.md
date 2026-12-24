# @raylane/plugin-sdk

Typed manifest schemas, signed registry helpers, CacheGuard contracts, RPC bridge types, and server plugin definitions for building [Raylane](https://github.com/imTingFeng/Raylane) plugins.

## Installation

```bash
npm install @raylane/plugin-sdk effect
# or
pnpm add @raylane/plugin-sdk effect
```

> `effect` (`^4.1.5`) is declared as a `peerDependency` so your plugin shares a single Effect runtime instance with the Raylane host (`HostModuleRegistry`).

## Subpath Exports

| Subpath                              | Contents                                                                                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@raylane/plugin-sdk`                | Barrel re-export of `manifest`, `registry`, `bridge`, `cacheGuard`, and `server`                                                                                 |
| `@raylane/plugin-sdk/manifest`       | `RaylanePluginManifest`, `decodePluginManifest`, `PluginRuntimeDescriptor`, hook and contribution schemas                                                        |
| `@raylane/plugin-sdk/registry`       | `PluginRegistryDocument`, `SignedPluginRegistryEnvelope`, `isApiVersionCompatible`, `resolveHostPlatform`, `selectRegistryAssetForPlatform`                      |
| `@raylane/plugin-sdk/bridge`         | `RpcNamespace`, `isValidRpcNamespace`, `RpcRequest`, `RpcResponse`, `StreamFrame`, `HookInvocation`, `HookDecision`, `PluginScopeBrokerService`                  |
| `@raylane/plugin-sdk/cacheGuard`     | `AdapterCacheProfile`, `computeProfileKey`, `OpenPrepareContribution`, `OpenContribution`, `TurnContextContribution`, `CompactContribution`, `CacheImpactReport` |
| `@raylane/plugin-sdk/server`         | `defineServerPlugin`, `RaylaneServerPlugin`, `PluginServerContext`, `PluginKvStore`, `PluginScheduleHandle`                                                      |
| `@raylane/plugin-sdk/legacyImporter` | Read-only legacy workspace migration runtime types                                                                                                               |

## Quick Start

```ts
import * as Effect from "effect/Effect";
import { defineServerPlugin } from "@raylane/plugin-sdk/server";
import type { RaylanePluginManifest } from "@raylane/plugin-sdk/manifest";

const manifest: RaylanePluginManifest = {
  id: "community.hello-raylane",
  name: "Hello Raylane",
  version: "0.1.0",
  apiVersion: "1.0.0",
  minApiVersion: "1.0.0",
  execution: "trusted-worker",
  trust: "local-dev",
  entry: { server: "./src/index.ts" },
  permissions: {
    rpcScopes: ["orchestration:read"],
    storage: "kv",
    hooks: [{ name: "agent.turn.before", onError: "pass", timeoutMs: 150 }],
  },
};

export default defineServerPlugin({
  manifest,
  activate: (ctx) =>
    ctx.hooks.register("agent.turn.before", () =>
      Effect.succeed({
        verdict: "pass",
        contribution: { appendContext: "[hello-raylane] Plugin active." },
      }),
    ),
});
```

## Documentation

- [Raylane Plugin Developer Guide](https://github.com/imTingFeng/Raylane/blob/develop/docs/raylane/plugin-developer-guide.md)
- [Minimal Community Plugin Template (`examples/plugins/hello-raylane`)](https://github.com/imTingFeng/Raylane/tree/develop/examples/plugins/hello-raylane)
- [Declarative UI Protocol (`@raylane/plugin-ui-renderer`)](https://github.com/imTingFeng/Raylane/tree/develop/packages/plugin-ui-renderer)

## License

MIT

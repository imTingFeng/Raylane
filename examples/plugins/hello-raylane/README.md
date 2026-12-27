# Hello Raylane (`community.hello-raylane`)

Minimal runnable community plugin template demonstrating:

- A schema-validated [`raylane-plugin.json`](./raylane-plugin.json) manifest
- A declarative panel built strictly from Raylane's 12 frozen UI primitives (`@raylane/plugin-ui-renderer/protocol`)
- A CacheGuard-safe `agent.turn.before` hook with scoped KV persistence (`@raylane/plugin-sdk/server`)
- Scoped RPC handlers (`plugins.community.hello-raylane.greet` and `plugins.community.hello-raylane.renderPanel`)
- Standalone Node tests (`tests/plugin.verify.ts`)

## Local Development

1. Install dependencies in a standalone copy of this directory:

   ```bash
   npm install
   npm run typecheck
   npm test
   ```

2. Copy or link the plugin folder into `~/.raylane/plugins/community.hello-raylane/` (remember to replace `@raylane/*` runtime imports with `@raylane/*` or bundle with esbuild aliases when running directly under Raylane v0.1's `HostModuleRegistry` source hot-reload).
3. Open **Raylane Control Center -> Plugins**, review the declared permissions, and approve + enable `community.hello-raylane`.

See [Plugin Developer Guide](../../../docs/raylane/plugin-developer-guide.md) for the complete lifecycle, security model, and signing workflow.

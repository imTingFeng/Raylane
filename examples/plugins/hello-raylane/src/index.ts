import * as Effect from "effect/Effect";
import {
  isValidRpcNamespace,
  type HookDecision,
  type RpcNamespace,
  type RpcRequest,
  type RpcResponse,
} from "@raylane/plugin-sdk/bridge";
import type { TurnContextContribution } from "@raylane/plugin-sdk/cacheGuard";
import type { RaylanePluginManifest } from "@raylane/plugin-sdk/manifest";
import { defineServerPlugin, type PluginServerContext } from "@raylane/plugin-sdk/server";

import { buildHelloPanel, type HelloPanelState } from "./ui.ts";

export interface HelloPluginConfig {
  readonly prefix?: string | undefined;
  readonly includeTurnBanner?: boolean | undefined;
}

export const PLUGIN_ID = "community.hello-raylane";
export const GREET_RPC_NAMESPACE: RpcNamespace = "plugins.community.hello-raylane.greet";
export const RENDER_PANEL_RPC_NAMESPACE: RpcNamespace =
  "plugins.community.hello-raylane.renderPanel";

const KV_NAMESPACE = "hello-state";
const KV_COUNT_KEY = "greetingCount";

export const manifest: RaylanePluginManifest = {
  id: PLUGIN_ID,
  name: "Hello Raylane",
  description:
    "Minimal community plugin template with 12-primitive declarative UI, CacheGuard-safe hook, and scoped RPC examples.",
  version: "0.1.0",
  apiVersion: "1.0.0",
  minApiVersion: "1.0.0",
  execution: "trusted-worker",
  trust: "local-dev",
  entryMode: "source",
  runtimeKind: "pure-js",
  entry: {
    server: "./src/index.ts",
  },
  permissions: {
    rpcScopes: ["orchestration:read"],
    networkHosts: [],
    secretNamespaces: [],
    storage: "kv",
    hooks: [
      {
        name: "agent.turn.before",
        onError: "pass",
        timeoutMs: 150,
      },
    ],
  },
  contributes: {
    panels: [
      {
        id: "hello-panel",
        titleI18n: "Hello Raylane",
        icon: "plug",
        mode: "declarative",
        defaultArea: "right",
      },
    ],
    commands: [
      {
        id: "community.hello-raylane.greet",
        titleI18n: "Send Hello Raylane Greeting",
      },
    ],
  },
};

export interface HelloRuntimeState {
  greetingCount: number;
  activeTab: HelloPanelState["activeTab"];
  includeTurnBanner: boolean;
  toneMode: HelloPanelState["toneMode"];
  lastRecipient: string;
}

export function createInitialHelloState(): HelloRuntimeState {
  return {
    greetingCount: 0,
    activeTab: "overview",
    includeTurnBanner: true,
    toneMode: "success",
    lastRecipient: "Raylane",
  };
}

export function handleHelloRpc(request: RpcRequest, state: HelloRuntimeState): RpcResponse {
  if (!isValidRpcNamespace(request.ns)) {
    return {
      seq: request.seq,
      ok: false,
      error: { code: "INVALID_NAMESPACE", message: `Invalid RPC namespace: ${request.ns}` },
    };
  }

  if (request.ns === GREET_RPC_NAMESPACE) {
    const body =
      typeof request.body === "object" && request.body !== null
        ? (request.body as { readonly name?: unknown })
        : {};
    const recipient =
      typeof body.name === "string" && body.name.trim().length > 0 ? body.name.trim() : "Raylane";
    state.greetingCount += 1;
    state.lastRecipient = recipient;
    return {
      seq: request.seq,
      ok: true,
      body: {
        message: `Hello, ${recipient}!`,
        greetingCount: state.greetingCount,
        panel: buildHelloPanel(state),
      },
    };
  }

  if (request.ns === RENDER_PANEL_RPC_NAMESPACE) {
    const body =
      typeof request.body === "object" && request.body !== null
        ? (request.body as {
            readonly activeTab?: unknown;
            readonly includeTurnBanner?: unknown;
            readonly toneMode?: unknown;
          })
        : {};
    if (body.activeTab === "overview" || body.activeTab === "logs") {
      state.activeTab = body.activeTab;
    }
    if (typeof body.includeTurnBanner === "boolean") {
      state.includeTurnBanner = body.includeTurnBanner;
    }
    if (body.toneMode === "info" || body.toneMode === "success") {
      state.toneMode = body.toneMode;
    }
    return {
      seq: request.seq,
      ok: true,
      body: {
        panel: buildHelloPanel(state),
      },
    };
  }

  return {
    seq: request.seq,
    ok: false,
    error: { code: "UNKNOWN_METHOD", message: `Unhandled RPC namespace: ${request.ns}` },
  };
}

const activateHelloPlugin = Effect.fn("helloRaylane.activate")(function* (
  ctx: PluginServerContext<HelloPluginConfig>,
) {
  yield* ctx.hooks.register(
    "agent.turn.before",
    () =>
      Effect.gen(function* () {
        const config = yield* ctx.getConfig();
        if (config.includeTurnBanner === false) {
          return { verdict: "pass" } satisfies HookDecision;
        }
        const rawCount = yield* ctx.storage.kv.get(KV_NAMESPACE, KV_COUNT_KEY);
        const nextCount = (rawCount ? Number.parseInt(rawCount, 10) || 0 : 0) + 1;
        yield* ctx.storage.kv
          .set(KV_NAMESPACE, KV_COUNT_KEY, String(nextCount))
          .pipe(Effect.ignore);
        const prefix = config.prefix?.trim() || "hello-raylane";
        const contribution: TurnContextContribution = {
          appendContext: `[${prefix}] Active plugin turn #${nextCount}.`,
        };
        return {
          verdict: "pass",
          contribution,
        } satisfies HookDecision;
      }),
    { onError: "pass", timeoutMs: 150 },
  );
});

export const plugin = defineServerPlugin<HelloPluginConfig>({
  manifest,
  activate: activateHelloPlugin,
});

export function dispose(): void {
  // Release any timers or external handles here when Raylane swaps plugin revisions.
}

export default plugin;

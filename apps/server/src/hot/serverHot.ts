// @effect-diagnostics nodeBuiltinImport:off -- Local previews verify a single signed snapshot and watch its atomic replacement.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeVM from "node:vm";
import * as bundled from "./logic.ts";

declare const __RAYLANE_SERVER_HOT_KEY__: string;
declare const __RAYLANE_SERVER_HOT_VERSION__: string;
type Logic = typeof bundled;
let active: Logic = bundled;

// Keep module references stable across updates, including for already constructed drivers.
export const serverLogic: Logic = {
  quotaFamily: (...args) => active.quotaFamily(...args),
  renewalCooldownMs: () => active.renewalCooldownMs(),
  defaultRouteForStrategy: (strategy) => active.defaultRouteForStrategy(strategy),
};

function compile(code: string, onFailure: () => void): Logic {
  // Only locally signed code is trusted. No host objects, imports or credentials cross the boundary.
  const context = NodeVM.createContext(
    {},
    {
      codeGeneration: { strings: false, wasm: false },
      microtaskMode: "afterEvaluate",
    },
  );
  const run = (source: string) =>
    new NodeVM.Script(source).runInContext(context, { timeout: 100 }) as unknown;
  run(code);
  let validating = true;
  function call<T>(
    expression: string,
    valid: (value: unknown) => value is T,
    fallback: () => T,
  ): T {
    try {
      const value = run(expression);
      if (valid(value)) return value;
    } catch {
      // Never log module output or exception payloads.
    }
    if (validating) throw new Error("Invalid local server module.");
    onFailure();
    return fallback();
  }
  const logic: Logic = {
    quotaFamily: (id, name) =>
      call(
        "RaylaneLogic.quotaFamily(" + JSON.stringify(id) + "," + JSON.stringify(name) + ")",
        (value): value is string =>
          typeof value === "string" && value.length > 0 && value.length <= 256,
        () => bundled.quotaFamily(id, name),
      ),
    renewalCooldownMs: () =>
      call(
        "RaylaneLogic.renewalCooldownMs()",
        (value): value is number =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= 60_000 &&
          value <= 3_600_000,
        bundled.renewalCooldownMs,
      ),
    defaultRouteForStrategy: (strategy) =>
      call(
        "RaylaneLogic.defaultRouteForStrategy(" + JSON.stringify(strategy) + ")",
        (value): value is ReturnType<Logic["defaultRouteForStrategy"]> =>
          value === "direct" || (strategy !== "off" && strategy !== "auto" && value === strategy),
        () => bundled.defaultRouteForStrategy(strategy),
      ),
  };
  logic.renewalCooldownMs();
  logic.quotaFamily("gemini-session");
  logic.quotaFamily("3p-weekly", "Shared");
  for (const strategy of [
    "off",
    "auto",
    "model_relay",
    "background_split",
    "split_and_relay",
  ] as const) {
    logic.defaultRouteForStrategy(strategy);
  }
  validating = false;
  return logic;
}

export function watchServerLogic(
  baseDir: string,
  options = {
    version:
      typeof __RAYLANE_SERVER_HOT_VERSION__ === "string" ? __RAYLANE_SERVER_HOT_VERSION__ : "",
    modulus: typeof __RAYLANE_SERVER_HOT_KEY__ === "string" ? __RAYLANE_SERVER_HOT_KEY__ : "",
  },
) {
  const { version, modulus } = options;
  if (!modulus || !/^\d+\.\d+\.\d+-local\.\d+$/.test(version)) return () => {};
  const directory = NodePath.join(baseDir, "hot", version);
  const file = NodePath.join(directory, "current.server");
  const status = NodePath.join(directory, "status.json");
  const key = NodeCrypto.createPublicKey({
    format: "jwk",
    key: {
      kty: "RSA",
      e: "AQAB",
      n: Buffer.from(modulus, "base64").toString("base64url"),
    },
  });
  let digest: string | null = null;
  const report = (state: string) => {
    try {
      const temp = status + "." + NodeCrypto.randomUUID();
      NodeFS.writeFileSync(temp, JSON.stringify({ version, pid: NodeProcess.pid, state, digest }), {
        flag: "wx",
      });
      NodeFS.renameSync(temp, status);
    } catch {
      // A read-only profile must not affect server availability.
    }
  };
  const reset = (state: string) => {
    active = bundled;
    digest = null;
    report(state);
  };
  const reload = () => {
    try {
      const stat = NodeFS.statSync(file, { throwIfNoEntry: false });
      if (!stat) return reset("bundled");
      if (!stat.isFile() || stat.size > 262144) throw new Error("Invalid snapshot size.");
      const data = NodeFS.readFileSync(file);
      const body = data.subarray(256);
      if (!NodeCrypto.verify("sha256", body, key, data.subarray(0, 256)))
        throw new Error("Invalid signature.");
      const manifest = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
      if (
        manifest.kind !== "raylane-server-logic-v1" ||
        manifest.version !== version ||
        typeof manifest.code !== "string"
      ) {
        throw new Error("Incompatible local server snapshot.");
      }
      const next = compile(manifest.code, () => reset("rolled-back"));
      digest = NodeCrypto.createHash("sha256").update(body).digest("hex");
      active = next;
      report("applied");
    } catch {
      report("rejected");
    }
  };
  let watcher: NodeFS.FSWatcher | undefined;
  try {
    NodeFS.mkdirSync(directory, { recursive: true });
    // Arm the directory before reading. An atomic rename can beat watchFile's first async stat.
    watcher = NodeFS.watch(directory, { persistent: false }, (_, name) => {
      if (name === "current.server") reload();
    });
    watcher.on("error", () => {
      watcher?.close();
      reset("disabled");
    });
    reload();
  } catch {
    watcher?.close();
    reset("disabled");
  }
  return () => {
    watcher?.close();
    active = bundled;
  };
}

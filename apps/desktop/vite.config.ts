import "vite-plus/test/config";
import * as NodeOS from "node:os";

import { defaultInclude, defineConfig } from "vite-plus";
import { Rolldown } from "vite-plus/pack";

import { isDesktopRuntimeExternalDependency } from "../../scripts/lib/desktop-external-packages.ts";
import { loadRepoEnv } from "../../scripts/lib/public-config.ts";

const repoEnv = loadRepoEnv();
const domTests = ["src/preview/PickPreload.test.ts"];

// Install only bundle externals; the server bundle already carries its dependency tree.
const isMainProcessExternal = (id: string) =>
  id === "electron" || id.startsWith("electron/") || isDesktopRuntimeExternalDependency(id);
// tsdown runs onSuccess through a shell. dash forks instead of exec'ing the last command, which
// would leave an `sh` between `vp pack` and the supervisor and hide `vp pack` dying from it.
const devElectronCommand =
  // oxlint-disable-next-line raylane/no-global-process-runtime -- Build config has no Effect runtime.
  NodeOS.platform() === "win32"
    ? "node scripts/dev-electron.mjs"
    : "exec node scripts/dev-electron.mjs";
const desktopTarget = repoEnv.RAYLANE_DESKTOP_PLATFORM?.trim();
// oxlint-disable-next-line raylane/no-global-process-runtime -- A local build defaults to its host platform.
const macPasskeys = desktopTarget ? desktopTarget === "mac" : NodeOS.platform() === "darwin";
const clientOnly = process.env.RAYLANE_DESKTOP_CLIENT_ONLY === "true";
const shouldLaunchElectronAfterPack = !clientOnly && process.env.RAYLANE_DESKTOP_DEV === "1";
const shellOutDir = clientOnly ? "dist-electron-client" : "dist-electron";
const publicConfigDefine = {
  __RAYLANE_LOCAL_UI_KEY__: JSON.stringify(
    clientOnly ? (process.env.RAYLANE_LOCAL_UI_KEY ?? "") : "",
  ),
  __RAYLANE_DESKTOP_CLIENT_ONLY__: JSON.stringify(clientOnly),
  __RAYLANE_MAC_PASSKEYS__: JSON.stringify(macPasskeys),
  __RAYLANE_BUILD_IDENTITY_PUBLISHABLE_KEY__: JSON.stringify(
    repoEnv.RAYLANE_IDENTITY_PUBLISHABLE_KEY?.trim() ?? "",
  ),
};

const PAGE_WORLD_MODULE = /[\\/]src[\\/]preview[\\/]PageWorld\.ts$/;

/**
 * The preview preload passes `installPageWorld` to `contextBridge.executeInMainWorld`, which runs
 * the function's source text in the page. Inline the module's imports into the function body so
 * that text is complete on its own.
 */
const pageWorldFunction = (): Rolldown.Plugin => ({
  name: "raylane:preview-page-world",
  async load(id) {
    if (!PAGE_WORLD_MODULE.test(id)) return null;
    const bundle = await Rolldown.rolldown({ input: id, platform: "browser" });
    try {
      const { output } = await bundle.generate({ format: "iife", name: "pageWorld" });
      for (const file of await bundle.watchFiles) this.addWatchFile(file);
      return `export function installPageWorld(host) {\n${output[0].code}\nreturn pageWorld.installPageWorld(host);\n}\n`;
    } finally {
      await bundle.close();
    }
  },
});

export default defineConfig({
  run: {
    tasks: {
      build: {
        command:
          "node scripts/build-browser-secret.mjs && node scripts/build-preview-annotation-css.mjs && vp pack",
        dependsOn: ["raylane#build"],
        cache: false,
      },
      "build:client": {
        command:
          "node scripts/build-browser-secret.mjs && node scripts/build-preview-annotation-css.mjs && cross-env RAYLANE_DESKTOP_CLIENT_ONLY=true vp pack",
        dependsOn: ["@raylane/web#build:client"],
        cache: false,
      },
      // CI bundle jobs skip the Linux browser secret helper; packaging stages one per arch.
      "build:bundle": {
        command: "node scripts/build-preview-annotation-css.mjs && vp pack",
        dependsOn: ["raylane#build"],
        cache: false,
      },
      dev: {
        command:
          "node scripts/build-browser-secret.mjs && node scripts/build-preview-annotation-css.mjs && cross-env RAYLANE_DESKTOP_DEV=1 vp pack --watch",
        dependsOn: ["raylane#build"],
        cache: false,
      },
      "dev:bundle": {
        command:
          "node scripts/build-browser-secret.mjs && node scripts/build-preview-annotation-css.mjs && vp pack --watch",
        cache: false,
      },
      "dev:electron": {
        command: "node scripts/dev-electron.mjs",
        dependsOn: ["raylane#build"],
        cache: false,
      },
      // A local tsbuildinfo is leftover build state, not a typecheck input.
      typecheck: {
        command: "effect-tsgo tsrs --noEmit",
        cache: { input: [{ auto: true }, "!*.tsbuildinfo"] },
      },
    },
  },
  pack: [
    {
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      define: publicConfigDefine,
      outputOptions: { codeSplitting: false },
      entry: ["src/main.ts"],
      clean: true,
      deps: {
        alwaysBundle: (id) => !id.startsWith("node:") && !isMainProcessExternal(id),
        neverBundle: isMainProcessExternal,
        onlyBundle: false,
      },
      ...(shouldLaunchElectronAfterPack ? { onSuccess: devElectronCommand } : {}),
    },
    {
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      define: publicConfigDefine,
      entry: [
        ...(clientOnly ? [] : ["src/backend/DesktopBackendRecoveryWorker.ts"]),
        "src/electron/WindowsForegroundFocusWorker.ts",
        "src/snapShot/GlobalShiftShortcutWorker.ts",
        "src/snapShot/RegionSnapShotWorker.ts",
        "src/snapShot/SnapShotAccessibilityWorker.ts",
      ],
      clean: false,
      deps: {
        alwaysBundle: (id) => !id.startsWith("node:") && !isMainProcessExternal(id),
        neverBundle: isMainProcessExternal,
        onlyBundle: false,
      },
    },
    {
      // Boot requires the client cache. Only combined packages prepare the server cache.
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: [
        "src/boot.ts",
        "src/compileCache.ts",
        ...(clientOnly ? [] : ["src/serverCompileCache.ts"]),
      ],
      clean: false,
      deps: {
        neverBundle: (id) => id === "./main.cjs" || id === "./compileCache.cjs",
      },
    },
    {
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      define: publicConfigDefine,
      entry: ["src/preload.ts"],
    },
    {
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: ["src/preview-pick-preload.ts"],
      plugins: [pageWorldFunction()],
      deps: {
        alwaysBundle: (id) => id === "@raylane/shared/keybindingMatching",
      },
    },
    {
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: ["src/preview-pip-preload.ts"],
    },
    {
      // Sandboxed preloads must be self-contained, without shared runtime chunks.
      format: "cjs",
      outDir: shellOutDir,
      dts: false,
      sourcemap: true,
      outExtensions: () => ({ js: ".cjs" }),
      entry: ["src/mac-permission-preload.ts"],
    },
  ],
  test: {
    // The Windows lane runs workspace suites concurrently; filesystem-heavy
    // desktop integration tests can exceed Vitest's 5 second default there.
    testTimeout: 15_000,
    // `require("electron")` downloads a missing binary, so concurrent workers race to
    // extract it into the same dist/. Install it once before any worker starts.
    globalSetup: ["./scripts/ensure-electron-runtime.mjs"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: [...defaultInclude, "../../native/kde-snap-shot/src/*.test.ts"],
          exclude: ["**/node_modules/**", ...domTests],
          setupFiles: [
            "../../packages/shared/src/testing/longTempDir.ts",
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          include: domTests,
          // Guest preloads run in the page; these tests drive them against a DOM.
          environment: "jsdom",
          setupFiles: [
            "../../packages/shared/src/testing/providerEnv.ts",
            "../../packages/shared/src/testing/gitEnv.ts",
          ],
        },
      },
    ],
  },
});

// @effect-diagnostics nodeBuiltinImport:off -- Standalone build for the native iOS transport.
import * as NodePath from "node:path";
import { defineConfig } from "vite-plus";

export default defineConfig({
  publicDir: false,
  build: {
    target: "safari17",
    outDir: NodePath.resolve(
      import.meta.dirname,
      "../../ios/Sources/RaylanePluginUI/Resources/RTC",
    ),
    emptyOutDir: false,
    lib: {
      entry: NodePath.resolve(import.meta.dirname, "src/iosRtcEntry.ts"),
      formats: ["iife"],
      name: "RaylaneRtc",
      fileName: () => "ios-rtc.js",
    },
  },
});

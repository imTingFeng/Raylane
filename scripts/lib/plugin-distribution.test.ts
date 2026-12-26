import { readOfficialCatalog, type PluginRegistryDocument } from "@raylane/plugin-kernel";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "@effect/vitest";
import {
  assertReleaseCatalog,
  DISTRIBUTED_PLUGIN_IDS,
  verifyPluginDistribution,
} from "./plugin-distribution.ts";

const root = import.meta.dirname + "/../../apps/desktop/bundled-plugins";

function releaseFixture(catalog: PluginRegistryDocument): PluginRegistryDocument {
  return {
    ...catalog,
    keyId: "official-release",
    plugins: catalog.plugins.map((entry) => ({
      ...entry,
      assets: entry.assets.map((asset) => ({
        ...asset,
        url:
          "https://github.com/imTingFeng/Raylane/releases/download/v1.0.0/" +
          new URL(asset.url).pathname.split("/").at(-1),
      })),
    })),
  };
}

describe("offline distribution policy", () => {
  it.effect("keeps the historical catalog readable only for local packaging", () =>
    Effect.gen(function* () {
      const catalog = yield* readOfficialCatalog(root);
      expect(catalog.plugins.map((p) => p.id).toSorted()).toEqual(
        DISTRIBUTED_PLUGIN_IDS.toSorted(),
      );
      expect(() => verifyPluginDistribution(root, catalog, true)).not.toThrow();
      expect(() => verifyPluginDistribution(root, catalog, false)).toThrow(/official-release/);
      const legacy = { ...catalog, keyId: "official-release" };
      expect(() => assertReleaseCatalog(legacy)).toThrow(/GitHub release asset/);
    }),
  );

  it.effect("requires every supported plugin exactly once with compatible metadata", () =>
    Effect.gen(function* () {
      const catalog = releaseFixture(yield* readOfficialCatalog(root));
      expect(() => verifyPluginDistribution(root, catalog, false)).not.toThrow();
      const [first, ...rest] = catalog.plugins;
      if (!first) throw new Error("Empty catalog fixture");
      expect(() => assertReleaseCatalog({ ...catalog, plugins: rest })).toThrow(
        /Missing release plugins/,
      );
      expect(() =>
        assertReleaseCatalog({ ...catalog, plugins: [first, ...catalog.plugins] }),
      ).toThrow(/duplicate/);
      expect(() =>
        assertReleaseCatalog({ ...catalog, plugins: [{ ...first, assets: [] }, ...rest] }),
      ).toThrow(/Missing archives/);
      expect(() =>
        assertReleaseCatalog({
          ...catalog,
          plugins: [{ ...first, minApiVersion: "2.0.0" }, ...rest],
        }),
      ).toThrow(/incompatible/);
    }),
  );

  it.effect("detects a mismatch between a packaged tree and the catalog digest", () =>
    Effect.gen(function* () {
      const catalog = releaseFixture(yield* readOfficialCatalog(root));
      const plugins = catalog.plugins.map((entry) =>
        entry.id === "official.preview"
          ? {
              ...entry,
              assets: entry.assets.map((asset) => ({ ...asset, treeSha256: "0".repeat(64) })),
            }
          : entry,
      );
      expect(() => verifyPluginDistribution(root, { ...catalog, plugins }, false)).toThrow(
        /Invalid signed plugin tree/,
      );
    }),
  );
});

// @effect-diagnostics nodeBuiltinImport:off -- Packaging inspects the staged filesystem before distribution.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  DEFAULT_PLUGIN_API_VERSION,
  installedTreeDigest,
  isApiVersionCompatible,
  validateDownloadUrlOrigin,
} from "@raylane/plugin-kernel";
import type { PluginRegistryDocument } from "@raylane/plugin-sdk/registry";

export const BUNDLED_DEFAULT_OFFICIAL_PLUGINS = [
  "builtin.legacy-importer",
  "official.scm-github",
  "official.scm-gitlab",
  "official.preview",
  "official.snapshot",
] as const;

const ON_DEMAND = [
  "official.context-xray",
  "official.doc-office",
  "official.doc-pdf",
  "official.speech-native",
  ...["cursor", "fx", "grok", "kiro", "muse", "opencode", "pi"].map(
    (id) => "official.provider-" + id,
  ),
  ...["dingtalk", "feishu", "napcat-qq", "qq-official", "telegram", "wecom"].map(
    (id) => "official.transport-" + id,
  ),
];

export const DISTRIBUTED_PLUGIN_IDS = [...BUNDLED_DEFAULT_OFFICIAL_PLUGINS, ...ON_DEMAND];

/** Validate the release inventory before signing or accepting a signed release in a package. */
export function assertReleaseCatalog(catalog: PluginRegistryDocument): void {
  if (catalog.keyId !== "official-release")
    throw new Error("Expected an official-release catalog.");
  const remaining = new Set(DISTRIBUTED_PLUGIN_IDS);
  for (const entry of catalog.plugins) {
    if (!remaining.delete(entry.id)) throw new Error("Unexpected or duplicate plugin: " + entry.id);
    if (
      entry.trust !== "official" ||
      !isApiVersionCompatible(DEFAULT_PLUGIN_API_VERSION, entry.minApiVersion)
    ) {
      throw new Error("Untrusted or incompatible plugin: " + entry.id);
    }
    if (!entry.assets.length) throw new Error("Missing archives for " + entry.id);
    const platforms = new Set<string>();
    for (const asset of entry.assets) {
      if (platforms.has(asset.platform)) throw new Error("Duplicate platform for " + entry.id);
      platforms.add(asset.platform);
      const platformSpecific =
        entry.id === "official.provider-cursor" || entry.id === "official.speech-native";
      if (platformSpecific === (asset.platform === "noarch"))
        throw new Error("Unexpected archive platform for " + entry.id);
      if (
        !Number.isSafeInteger(asset.sizeBytes) ||
        asset.sizeBytes <= 0 ||
        !/^[0-9a-f]{64}$/.test(asset.sha256) ||
        !/^[0-9a-f]{64}$/.test(asset.treeSha256 ?? "")
      ) {
        throw new Error("Invalid archive size or digest for " + entry.id);
      }
      const url = validateDownloadUrlOrigin(asset.url);
      const filename = encodeURIComponent(
        entry.id + "-" + entry.version + "-" + asset.platform + ".tgz",
      );
      const path = url.pathname.split("/");
      if (
        url.origin !== "https://github.com" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        path.length !== 7 ||
        path.slice(1, 5).join("/").toLowerCase() !== "imtingfeng/raylane/releases/download" ||
        !path[5] ||
        /-local[.]/i.test(path[5]) ||
        path[6] !== filename
      ) {
        throw new Error("Expected a Raylane GitHub release asset for " + entry.id);
      }
    }
  }
  if (remaining.size) throw new Error("Missing release plugins: " + [...remaining].join(", "));
}

/** Check the signed trees of the four extensions and importer in the staged desktop or server. */
export function verifyPluginDistribution(
  directory: string,
  catalog: PluginRegistryDocument,
  allowLocalTest: boolean,
): void {
  if (!allowLocalTest || catalog.keyId !== "local-test") assertReleaseCatalog(catalog);
  for (const item of NodeFS.readdirSync(directory, { withFileTypes: true })) {
    if (item.isFile() && (item.name === "registry.json" || item.name === "registry-public.pem"))
      continue;
    if (!item.isDirectory() || !BUNDLED_DEFAULT_OFFICIAL_PLUGINS.some((id) => id === item.name)) {
      throw new Error("Unexpected bundled plugin or file: " + item.name);
    }
  }
  for (const id of BUNDLED_DEFAULT_OFFICIAL_PLUGINS) {
    const matches = catalog.plugins.filter((plugin) => plugin.id === id);
    const entry = matches[0];
    const tree = entry?.assets.find((asset) => asset.platform === "noarch")?.treeSha256;
    if (
      !entry ||
      matches.length !== 1 ||
      entry.trust !== "official" ||
      !isApiVersionCompatible(DEFAULT_PLUGIN_API_VERSION, entry.minApiVersion) ||
      !tree ||
      installedTreeDigest(NodePath.join(directory, id)) !== tree
    ) {
      throw new Error("Invalid signed plugin tree: " + id);
    }
  }
}

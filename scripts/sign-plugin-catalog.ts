// @effect-diagnostics nodeBuiltinImport:off -- Release tool signing local distribution artifacts.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { decodePluginManifest } from "@raylane/plugin-sdk/manifest";
import {
  decodePluginRegistryDocument,
  type PluginRegistryEntry,
  type PluginHostPlatform,
} from "@raylane/plugin-sdk/registry";
import {
  readSafeTarGzEntries,
  archiveTreeDigest,
  createTarGzArchive,
  readOfficialCatalog,
} from "@raylane/plugin-kernel";
import {
  BUNDLED_DEFAULT_OFFICIAL_PLUGINS,
  assertReleaseCatalog,
} from "./lib/plugin-distribution.ts";
import * as DateTime from "effect/DateTime";

const [directory, downloadBase, keyFile, mode] = process.argv.slice(2);
if (!directory || !downloadBase || !keyFile || new URL(downloadBase).protocol !== "https:") {
  throw new Error(
    "Usage: node scripts/sign-plugin-catalog.ts <archives-dir> <https-download-base> <private-key-path|--local-test> [--include-extensions|--refresh-bundled]",
  );
}
const key =
  keyFile === "--local-test"
    ? NodeCrypto.generateKeyPairSync("ed25519").privateKey
    : NodeCrypto.createPrivateKey(NodeFS.readFileSync(keyFile));
if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 release key.");
const keyId = keyFile === "--local-test" ? "local-test" : "official-release";
const plugins = new Map<string, PluginRegistryEntry>();
// Local rebuilds keep the verified on-demand entries and replace only the five bundled trees.
if (mode === "--refresh-bundled" || mode === "--include-extensions") {
  const root = NodePath.resolve(import.meta.dirname, "../apps/desktop/bundled-plugins");
  if (mode === "--refresh-bundled") {
    if (keyId !== "local-test") throw new Error("Bundled refresh is only for local builds.");
    const previous = await Effect.runPromise(readOfficialCatalog(root));
    if (previous.keyId !== keyId) throw new Error("Refusing to replace a release catalog.");
    NodeFS.mkdirSync(directory, { recursive: true });
    if (NodeFS.readdirSync(directory).length) throw new Error("Use an empty archive directory.");
    for (const entry of previous.plugins) {
      if (!BUNDLED_DEFAULT_OFFICIAL_PLUGINS.some((id) => id === entry.id))
        plugins.set(entry.id, entry);
    }
  }
  for (const id of BUNDLED_DEFAULT_OFFICIAL_PLUGINS) {
    if (mode === "--include-extensions" && id === "builtin.legacy-importer") continue;
    const dir = NodePath.join(root, id);
    const files = [
      "raylane-plugin.json",
      "dist/server.cjs",
      ...(id === "builtin.legacy-importer" ? ["dist/importer.cjs"] : []),
    ];
    const contents = files.map((path) => ({
      path,
      content: NodeFS.readFileSync(NodePath.join(dir, path)),
    }));
    const manifest = await Effect.runPromise(
      decodePluginManifest(JSON.parse(contents[0]!.content.toString())),
    );
    if (manifest.id !== id) throw new Error("Unexpected plugin ID in " + dir);
    const archive = createTarGzArchive(contents);
    NodeFS.writeFileSync(
      NodePath.join(directory, id + "-" + manifest.version + "-noarch.tgz"),
      archive,
      { flag: "wx" },
    );
  }
} else if (mode) throw new Error("Unknown catalog option: " + mode);
for (const file of NodeFS.readdirSync(directory)
  .filter((f) => f.endsWith(".tgz"))
  .sort()) {
  const archive = NodeFS.readFileSync(NodePath.join(directory, file));
  const files = readSafeTarGzEntries(archive, {
    maxFileBytes: 96 * 1024 * 1024,
    maxTotalBytes: 256 * 1024 * 1024,
  });
  const raw = files.find((f) => f.path === "raylane-plugin.json");
  if (!raw) throw new Error("No manifest in " + file);
  const m = await Effect.runPromise(
    decodePluginManifest(JSON.parse(Buffer.from(raw.bytes).toString())),
  );
  if (m.entryMode !== "prebuilt") throw new Error("Expected a prebuilt plugin: " + file);
  const required = [m.entry?.server, m.entry?.client, m.entry?.sandboxHtml];
  if (m.id === "builtin.legacy-importer") required.push("dist/importer.cjs");
  if (m.id === "official.context-xray") required.push("dist/observer.cjs");
  if (
    !m.entry?.server ||
    required.some(
      (path) => path !== undefined && !files.some((f) => f.path === path && f.bytes.length > 0),
    )
  ) {
    throw new Error("Missing prebuilt entry in " + file);
  }
  const platform = (file.match(/-(win32|darwin|linux)-(x64|arm64)\.tgz$/)?.[0].slice(1, -4) ??
    "noarch") as PluginHostPlatform;
  const asset = {
    platform,
    url: new URL(encodeURIComponent(file), downloadBase.replace(/\/?$/, "/")).href,
    sha256: NodeCrypto.createHash("sha256").update(archive).digest("hex"),
    treeSha256: archiveTreeDigest(files),
    sizeBytes: archive.length,
  };
  const entry: PluginRegistryEntry = {
    id: m.id,
    name: m.name,
    version: m.version,
    description: m.description ?? m.name,
    minApiVersion: m.minApiVersion ?? m.apiVersion,
    entryMode: "prebuilt",
    runtimeKind: m.runtimeKind ?? "pure-js",
    trust: "official",
    permissions: m.permissions,
    assets: [asset],
  };
  const prior = plugins.get(m.id);
  if (
    prior &&
    (prior.version !== entry.version ||
      prior.minApiVersion !== entry.minApiVersion ||
      prior.runtimeKind !== entry.runtimeKind ||
      prior.name !== entry.name ||
      prior.assets.some((a) => a.platform === platform) ||
      JSON.stringify(prior.permissions) !== JSON.stringify(m.permissions))
  )
    throw new Error("Conflicting plugin metadata in " + file);
  plugins.set(m.id, prior ? { ...prior, assets: [...prior.assets, asset] } : entry);
}
if (!plugins.size) throw new Error("No plugin archives found in " + directory);
const doc = {
  schemaVersion: 1,
  keyId,
  generatedAt: DateTime.formatIso(await Effect.runPromise(DateTime.now)),
  plugins: [...plugins.values()],
};
const validated = await Effect.runPromise(decodePluginRegistryDocument(doc));
if (keyId === "official-release") assertReleaseCatalog(validated);
const registryRaw = JSON.stringify(doc);
const signatureBase64 = NodeCrypto.sign(null, Buffer.from(registryRaw), key).toString("base64");
NodeFS.writeFileSync(
  NodePath.join(directory, "registry.json"),
  JSON.stringify({ keyId, registryRaw, signatureBase64 }),
);
NodeFS.writeFileSync(
  NodePath.join(directory, "registry-public.pem"),
  NodeCrypto.createPublicKey(key).export({ type: "spki", format: "pem" }),
);

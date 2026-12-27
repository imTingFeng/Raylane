// @effect-diagnostics nodeBuiltinImport:off -- Unit test passes node:path.posix.join into pure path helpers.
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import {
  RAYLANE_AUMID_DEV,
  RAYLANE_AUMID_PROD,
  RAYLANE_BRAND_NAME,
  RAYLANE_GITHUB_REPOSITORY,
  RAYLANE_HOME_DIR_NAME,
  RAYLANE_HOME_ENV_VAR,
  RAYLANE_PROTOCOL_SCHEME,
  RAYLANE_WEBSITE_URL,
  resolveRaylaneDirectoryLayout,
  resolveLegacyReadOnlyImportCandidates,
} from "./raylanePaths.ts";

describe("raylanePaths", () => {
  it("defines independent Raylane identity constants", () => {
    assert.equal(RAYLANE_BRAND_NAME, "Raylane");
    assert.equal(RAYLANE_WEBSITE_URL, "https://cobyte.didyou.eat");
    assert.equal(RAYLANE_PROTOCOL_SCHEME, "raylane");
    assert.equal(RAYLANE_HOME_DIR_NAME, ".raylane");
    assert.equal(RAYLANE_HOME_ENV_VAR, "RAYLANE_HOME");
    assert.equal(RAYLANE_AUMID_PROD, "dev.raylane.desktop");
    assert.equal(RAYLANE_AUMID_DEV, "dev.raylane.desktop.dev");
    assert.equal(RAYLANE_GITHUB_REPOSITORY, "imTingFeng/Raylane");
  });

  it("resolves isolated ~/.raylane plugin and audit directories", () => {
    const layout = resolveRaylaneDirectoryLayout("/Users/alice/.raylane", NodePath.posix.join);
    assert.deepStrictEqual(layout, {
      baseDir: "/Users/alice/.raylane",
      pluginsDir: "/Users/alice/.raylane/plugins",
      pluginsDevDir: "/Users/alice/.raylane/plugins-dev",
      pluginsConfigPath: "/Users/alice/.raylane/plugins.yml",
      pluginsDataDir: "/Users/alice/.raylane/plugins-data",
      auditDir: "/Users/alice/.raylane/audit",
      artifactsDir: "/Users/alice/.raylane/artifacts",
    });
  });

  it("enumerates read-only legacy import candidates without pointing into ~/.raylane", () => {
    const candidates = resolveLegacyReadOnlyImportCandidates("/Users/alice", NodePath.posix.join);
    assert.equal(candidates.length, 4);
    assert.deepStrictEqual(candidates[3], {
      sourceBrand: "cobyte",
      baseDir: "/Users/alice/.cobyte",
      settingsPath: "/Users/alice/.cobyte/userdata/settings.json",
      keybindingsPath: "/Users/alice/.cobyte/userdata/keybindings.json",
    });
    assert.equal(candidates[0]?.sourceBrand, "bytedock");
    assert.equal(candidates[0]?.baseDir, "/Users/alice/.bytedock");
    assert.equal(candidates[0]?.settingsPath, "/Users/alice/.bytedock/userdata/settings.json");
    assert.equal(
      candidates[0]?.keybindingsPath,
      "/Users/alice/.bytedock/userdata/keybindings.json",
    );
    assert.equal(candidates[1]?.sourceBrand, "t3-plus");
    assert.equal(candidates[1]?.settingsPath, "/Users/alice/.t3-plus/userdata/settings.json");
    assert.equal(candidates[2]?.sourceBrand, "t3");
    assert.equal(candidates[2]?.settingsPath, "/Users/alice/.t3/userdata/settings.json");
  });
});

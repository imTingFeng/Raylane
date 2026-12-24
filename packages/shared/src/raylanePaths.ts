/**
 * Raylane isolated home directory layout & read-only legacy import discovery.
 *
 * Raylane stores all runtime data under `~/.raylane` so it never mutates or
 * collides with existing `~/.t3` or `~/.t3-plus` installations.
 */

export const RAYLANE_BRAND_NAME = "Raylane";
export const RAYLANE_WEBSITE_URL = "https://cobyte.didyou.eat";
export const RAYLANE_PROTOCOL_SCHEME = "raylane";
export const RAYLANE_HOME_DIR_NAME = ".raylane";
export const RAYLANE_HOME_ENV_VAR = "RAYLANE_HOME";
export const RAYLANE_AUMID_PROD = "dev.raylane.desktop";
export const RAYLANE_AUMID_DEV = "dev.raylane.desktop.dev";
export const RAYLANE_GITHUB_REPOSITORY = "imTingFeng/Raylane";

export interface RaylaneDirectoryLayout {
  readonly baseDir: string;
  readonly pluginsDir: string;
  readonly pluginsDevDir: string;
  readonly pluginsConfigPath: string;
  readonly pluginsDataDir: string;
  readonly auditDir: string;
  readonly artifactsDir: string;
}

export type JoinPathFn = (first: string, ...segments: ReadonlyArray<string>) => string;

export function resolveRaylaneDirectoryLayout(
  baseDir: string,
  joinPath: JoinPathFn,
): RaylaneDirectoryLayout {
  return {
    baseDir,
    pluginsDir: joinPath(baseDir, "plugins"),
    pluginsDevDir: joinPath(baseDir, "plugins-dev"),
    pluginsConfigPath: joinPath(baseDir, "plugins.yml"),
    pluginsDataDir: joinPath(baseDir, "plugins-data"),
    auditDir: joinPath(baseDir, "audit"),
    artifactsDir: joinPath(baseDir, "artifacts"),
  };
}

export interface LegacyImportCandidate {
  readonly sourceBrand: "bytedock" | "t3-plus" | "t3";
  readonly baseDir: string;
  readonly settingsPath: string;
  readonly keybindingsPath: string;
}

/**
 * Enumerates candidate legacy ByteDock / T3 directories for a one-time read-only import wizard.
 * Raylane must NEVER open or write to these paths in read-write mode.
 */
export function resolveLegacyReadOnlyImportCandidates(
  homeDirectory: string,
  joinPath: JoinPathFn,
): ReadonlyArray<LegacyImportCandidate> {
  const bytedockBase = joinPath(homeDirectory, ".bytedock");
  const plusBase = joinPath(homeDirectory, ".t3-plus");
  const officialBase = joinPath(homeDirectory, ".t3");
  return [
    {
      sourceBrand: "bytedock",
      baseDir: bytedockBase,
      settingsPath: joinPath(bytedockBase, "userdata", "settings.json"),
      keybindingsPath: joinPath(bytedockBase, "userdata", "keybindings.json"),
    },
    {
      sourceBrand: "t3-plus",
      baseDir: plusBase,
      settingsPath: joinPath(plusBase, "userdata", "settings.json"),
      keybindingsPath: joinPath(plusBase, "userdata", "keybindings.json"),
    },
    {
      sourceBrand: "t3",
      baseDir: officialBase,
      settingsPath: joinPath(officialBase, "userdata", "settings.json"),
      keybindingsPath: joinPath(officialBase, "userdata", "keybindings.json"),
    },
  ];
}

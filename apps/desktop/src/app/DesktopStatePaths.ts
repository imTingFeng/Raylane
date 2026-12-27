import * as Option from "effect/Option";

declare const __RAYLANE_DESKTOP_CLIENT_ONLY__: boolean;
export const clientOnlyBuild =
  typeof __RAYLANE_DESKTOP_CLIENT_ONLY__ !== "undefined" && __RAYLANE_DESKTOP_CLIENT_ONLY__;

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(raylaneHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(raylaneHome)) {
    return Option.none();
  }
  const trimmed = raylaneHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly raylaneHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.raylaneHome), () =>
    input.joinPath(input.homeDirectory, ".raylane"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly clientOnly: boolean;
  readonly joinPath: JoinPath;
  readonly raylaneHome: Option.Option<string>;
}): string {
  // The connection catalog must use the same profile as its encrypted credentials.
  if (input.clientOnly) return input.joinPath(input.baseDir, "client");
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.raylaneHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}

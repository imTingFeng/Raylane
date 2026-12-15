import * as Option from "effect/Option";

declare const __COBYTE_DESKTOP_CLIENT_ONLY__: boolean;
export const clientOnlyBuild =
  typeof __COBYTE_DESKTOP_CLIENT_ONLY__ !== "undefined" && __COBYTE_DESKTOP_CLIENT_ONLY__;

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(cobyteHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(cobyteHome)) {
    return Option.none();
  }
  const trimmed = cobyteHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly cobyteHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.cobyteHome), () =>
    input.joinPath(input.homeDirectory, ".cobyte"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly clientOnly: boolean;
  readonly joinPath: JoinPath;
  readonly cobyteHome: Option.Option<string>;
}): string {
  // The connection catalog must use the same profile as its encrypted credentials.
  if (input.clientOnly) return input.joinPath(input.baseDir, "client");
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.cobyteHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}

import { commandDisplayText } from "@raylane/client-runtime/work-log/command-label";
import { msg } from "gt-react";

const INTENT_MESSAGES: Record<CommandIntentKind, string> = {
  build: msg("Build"),
  typecheck: msg("Checks", { $context: "CI checks section" }),
  lint: msg("Lint"),
  test: msg("Test"),
  git_commit: msg("Commit"),
  git_check: msg("Checks", { $context: "CI checks section" }),
  checks: msg("Checks", { $context: "CI checks section" }),
  install: msg("Install"),
  search: msg("Search"),
};

export function formatCommandIntentName(
  presentation: CommandPresentation,
  resolve: (message: string) => string,
): string | null {
  if (presentation.customIntent) return presentation.customIntent;
  if (presentation.intentKind === null) return null;
  const label = resolve(INTENT_MESSAGES[presentation.intentKind]);
  if (presentation.intentKind === "typecheck") return `TS ${label}`;
  if (presentation.intentKind === "git_commit" || presentation.intentKind === "git_check") {
    // oxlint-disable-next-line raylane/no-untranslated-copy -- Git proper noun prefix before localized label
    return `Git ${label}`;
  }
  return label;
}

const GENERIC_COMMAND_TITLES = new Set([
  "ran command",
  "run command",
  "running command",
  "command",
  "shell command",
  "execute command",
  "background command",
  "background work",
  "terminal command",
]);

function isGenericCommandTitle(raw: string | null | undefined): boolean {
  const normalized = raw?.trim().toLowerCase() ?? "";
  return normalized.length === 0 || GENERIC_COMMAND_TITLES.has(normalized);
}

/**
 * Strips leading shell env setup (`$env:PATH = ...;`, `Push-Location ...;`, `cd ... &&`)
 * so semantic intent matching and compact command previews focus on the real command.
 */
export function compactCommandPreview(rawCommand: string): string {
  const cleaned = commandDisplayText(rawCommand)
    .replace(/^(?:\$env:\w+\s*=\s*["'][^"']*["']\s*(?:;|\s)+)+/i, "")
    .replace(/^(?:Push-Location|Set-Location|cd)\s+[^\s;&]+\s*(?:;|&&|\s)+/i, "")
    .replace(/\s*(?:;|\s)+\$code\s*=\s*\$LASTEXITCODE.*$/i, "")
    .trim();
  return cleaned || commandDisplayText(rawCommand);
}

export type CommandIntentKind =
  | "build"
  | "typecheck"
  | "lint"
  | "test"
  | "git_commit"
  | "git_check"
  | "checks"
  | "install"
  | "search";

const SEMANTIC_RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly kind: CommandIntentKind;
}> = [
  {
    pattern:
      /\b(raylane-ui|ui:push|build-desktop|dist:desktop|build:client|electron-builder|nsis|vp\s+build|vite\s+build|pnpm\s+build|npm\s+run\s+build|cargo\s+build)\b/i,
    kind: "build",
  },
  { pattern: /\b(effect-tsgo|tsgo|tsc\b|typecheck)\b/i, kind: "typecheck" },
  { pattern: /\b(knip|vp\s+lint|eslint|oxlint|vp\s+fmt|prettier)\b/i, kind: "lint" },
  {
    pattern: /\b(vp\s+test|pnpm\s+test|npm\s+test|vitest|cargo\s+test|pytest|jest)\b/i,
    kind: "test",
  },
  { pattern: /\b(i18n-check|check-seams|check-zero-telemetry|check:changed)\b/i, kind: "checks" },
  { pattern: /\bgit\s+(commit|add|push|merge|rebase|cherry-pick)\b/i, kind: "git_commit" },
  {
    pattern:
      /\bgit\s+(log|status|diff|show|branch|rev-parse|fetch|pull|checkout|switch|worktree)\b/i,
    kind: "git_check",
  },
  { pattern: /\b(pnpm|npm|yarn|vp)\s+(i|install|add|update)\b/i, kind: "install" },
  { pattern: /\b(rg|Select-String|Get-ChildItem|grep|findstr)\b/i, kind: "search" },
];

function inferScriptName(preview: string): string | null {
  const match = /\bnode\s+(?:--run\s+)?([^\s;&]+)/i.exec(preview);
  if (!match?.[1]) return null;
  const parts = match[1].replaceAll("\\", "/").split("/");
  return parts.at(-1) ?? null;
}

export interface CommandPresentation {
  readonly intentKind: CommandIntentKind | null;
  readonly customIntent: string | null;
  readonly preview: string;
}

/**
 * Produces a concise semantic intent classification + cleaned command preview purely on the client.
 * Filters generic placeholder titles ("Ran command") so background processes stay recognizable.
 */
export function resolveCommandPresentation(input: {
  readonly title?: string | null | undefined;
  readonly description?: string | null | undefined;
  readonly command?: string | null | undefined;
}): CommandPresentation {
  const rawCommand = input.command?.trim() ?? "";
  const preview = rawCommand ? compactCommandPreview(rawCommand) : "";

  const explicit = !isGenericCommandTitle(input.description)
    ? input.description!.trim()
    : !isGenericCommandTitle(input.title)
      ? input.title!.trim()
      : null;

  if (explicit && explicit !== rawCommand && explicit !== preview) {
    return { intentKind: null, customIntent: explicit, preview: preview || explicit };
  }

  for (const rule of SEMANTIC_RULES) {
    if (rule.pattern.test(preview) || rule.pattern.test(rawCommand)) {
      return { intentKind: rule.kind, customIntent: null, preview: preview || rawCommand };
    }
  }

  return {
    intentKind: null,
    customIntent: preview ? inferScriptName(preview) : null,
    preview: preview || explicit || "",
  };
}

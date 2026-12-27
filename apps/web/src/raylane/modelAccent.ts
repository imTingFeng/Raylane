export type ModelBrand = "claude" | "gpt" | "gemini" | "neutral";

/**
 * Classifies a model/driver into one of Raylane's three lane colors.
 * Model name takes priority so cross-hosted models (e.g. Claude on Antigravity) keep their own color.
 */
export function resolveModelBrand(input: {
  readonly model?: string | null | undefined;
  readonly driver?: string | null | undefined;
  readonly providerInstanceId?: string | null | undefined;
}): ModelBrand {
  const model = (input.model ?? "").toLowerCase();
  if (/(claude|opus|sonnet|haiku)/.test(model)) return "claude";
  if (/(^gpt|codex|astra|^o[134]\b)/.test(model)) return "gpt";
  if (/(gemini|carbon|neon|argon)/.test(model)) return "gemini";

  const driver = (input.driver ?? "").toLowerCase();
  if (driver === "claudeagent" || driver === "anthropic") return "claude";
  if (driver === "codex" || driver === "openai") return "gpt";
  if (driver === "antigravity" || driver === "google") return "gemini";

  const instance = (input.providerInstanceId ?? "").toLowerCase();
  if (instance.includes("claude")) return "claude";
  if (instance.includes("codex") || instance.includes("openai")) return "gpt";
  if (instance.includes("gemini") || instance.includes("antigravity")) return "gemini";
  return "neutral";
}

export function formatCompactModelName(model?: string | null | undefined): string | null {
  const raw = model?.trim();
  if (!raw) return null;
  return raw
    .replace(/^models\//i, "")
    .replaceAll("-", " ")
    .replace(/^claude /i, "Claude ")
    .replace(/^gemini /i, "Gemini ")
    .replace(/^gpt /i, "GPT-");
}

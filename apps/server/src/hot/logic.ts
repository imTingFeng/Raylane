import type { CoordinatorExecutionRoute, CoordinatorStrategy } from "@raylane/contracts";

// This module runs both in the host and as a signed, self-contained update.
export function quotaFamily(bucketId: string, displayName?: string) {
  if (bucketId.startsWith("gemini-argon-")) return displayName?.trim() || "Gemini Argon";
  if (bucketId.startsWith("gemini-carbon-")) return displayName?.trim() || "Gemini Carbon";
  if (bucketId.startsWith("gemini-")) return "Gemini";
  if (bucketId.startsWith("3p-")) return "Claude & GPT (shared)";
  return displayName?.trim() || bucketId;
}

export function renewalCooldownMs() {
  return 5 * 60_000;
}

export function defaultRouteForStrategy(strategy: CoordinatorStrategy): CoordinatorExecutionRoute {
  return strategy === "off" || strategy === "auto" ? "direct" : strategy;
}

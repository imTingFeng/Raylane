import { describe, expect, it } from "vite-plus/test";

import { formatCompactModelName, resolveModelBrand } from "./modelAccent";

describe("resolveModelBrand", () => {
  it("prioritizes model name over hosting provider", () => {
    expect(
      resolveModelBrand({
        model: "claude-opus-5-5",
        driver: "antigravity",
        providerInstanceId: "antigravity:default",
      }),
    ).toBe("claude");
    expect(
      resolveModelBrand({
        model: "gpt-6.3-astra",
        driver: "antigravity",
      }),
    ).toBe("gpt");
    expect(
      resolveModelBrand({
        model: "gemini-4-neon",
        driver: "antigravity",
      }),
    ).toBe("gemini");
  });

  it("falls back to driver and providerInstanceId when model is absent", () => {
    expect(resolveModelBrand({ driver: "claudeAgent" })).toBe("claude");
    expect(resolveModelBrand({ driver: "codex" })).toBe("gpt");
    expect(resolveModelBrand({ driver: "antigravity" })).toBe("gemini");
    expect(resolveModelBrand({ providerInstanceId: "openai:work" })).toBe("gpt");
    expect(resolveModelBrand({})).toBe("neutral");
  });
});

describe("formatCompactModelName", () => {
  it("normalizes provider prefixes cleanly", () => {
    expect(formatCompactModelName("models/gemini-4-neon")).toBe("Gemini 4 neon");
    expect(formatCompactModelName("claude-opus-5-5")).toBe("Claude opus 5 5");
    expect(formatCompactModelName("gpt-6.3-codex")).toBe("GPT-6.3 codex");
    expect(formatCompactModelName("  ")).toBeNull();
  });
});

import { describe, expect, it } from "vite-plus/test";

import { m } from "~/i18n/messages";
import {
  compactCommandPreview,
  formatCommandIntentName,
  resolveCommandPresentation,
} from "./commandIntent";

describe("compactCommandPreview", () => {
  it("strips Windows PowerShell PATH and Push-Location boilerplate", () => {
    expect(
      compactCommandPreview(
        '$env:PATH = "E:\\Raylane\\node_modules\\.bin;$env:PATH"; Push-Location apps/web; effect-tsgo tsrs --noEmit; $code = $LASTEXITCODE; Pop-Location; exit $code',
      ),
    ).toBe("effect-tsgo tsrs --noEmit");
    expect(
      compactCommandPreview(
        '$env:PATH = "E:\\Raylane\\node_modules\\.bin;$env:PATH"\nPush-Location apps/web\neffect-tsgo tsrs --noEmit',
      ),
    ).toBe("effect-tsgo tsrs --noEmit");
  });
});

describe("resolveCommandPresentation", () => {
  it("ignores generic placeholder titles and maps known commands to semantic kinds", () => {
    const lint = resolveCommandPresentation({
      title: "Ran command",
      command: '$env:PATH = "E:\\Raylane\\node_modules\\.bin;$env:PATH"; vp run knip:check:files',
    });
    expect(lint).toEqual({
      intentKind: "lint",
      customIntent: null,
      preview: "vp run knip:check:files",
    });

    const gitCheck = resolveCommandPresentation({
      title: "Run command",
      command: "git log -n 5 --oneline",
    });
    expect(gitCheck).toEqual({
      intentKind: "git_check",
      customIntent: null,
      preview: "git log -n 5 --oneline",
    });
    expect(formatCommandIntentName(gitCheck, m)).toBe("Git Checks");

    const build = resolveCommandPresentation({
      title: "Ran command",
      command: "node scripts/raylane-ui.ts",
    });
    expect(build.intentKind).toBe("build");
  });

  it("preserves non-generic descriptions supplied by the tool", () => {
    expect(
      resolveCommandPresentation({
        description: "Build desktop installer",
        command: "node scripts/build-desktop-artifact.ts",
      }),
    ).toEqual({
      intentKind: null,
      customIntent: "Build desktop installer",
      preview: "node scripts/build-desktop-artifact.ts",
    });
  });
});

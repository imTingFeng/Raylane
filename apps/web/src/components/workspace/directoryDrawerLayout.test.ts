import { createPresetWorkspaceLayout } from "@raylane/client-runtime/state/workspace-layout";
import { expect, it, vi } from "vite-plus/test";
import { directoryDrawerLayout } from "./directoryDrawerLayout";

it("maps a narrow two-pane resize back to the original three-column dock", () => {
  const saved = createPresetWorkspaceLayout("pair", { directoryMode: "docked" });
  const save = vi.fn();
  const { layout, resizeSplit } = directoryDrawerLayout(saved, save);
  expect(layout.root).toMatchObject({ type: "split", sizes: [50, 50] });
  resizeSplit(saved.root.id, [60, 40]);
  expect(save).toHaveBeenCalledWith(saved.root.id, [20, 48, 32]);
  expect(saved.root).toMatchObject({ sizes: [20, 40, 40] });
});

import { createDefaultWorkspaceLayout } from "@raylane/client-runtime/state/workspace-layout";
import { expect } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { useThreadDetailsPreferences } from "../src/components/chat/threadDetailsPreferences";
import { useWorkspaceLayoutStore } from "../src/components/workspace/workspaceLayoutStore";

export async function prepareThreadLineage(): Promise<AsyncDisposable> {
  const { innerWidth, innerHeight } = window;
  const previousLayout = useWorkspaceLayoutStore.getState().layout;
  const previous = useThreadDetailsPreferences.getState();
  // A saved split or inactive tab can leave the main canvas too narrow for pinned details.
  await page.viewport(1920, 1080);
  useWorkspaceLayoutStore.setState({ layout: createDefaultWorkspaceLayout() });
  useThreadDetailsPreferences.setState({
    pinned: true,
    open: false,
    width: 360,
    detailsCollapsed: false,
  });
  return {
    [Symbol.asyncDispose]() {
      useThreadDetailsPreferences.setState(previous);
      useWorkspaceLayoutStore.setState({ layout: previousLayout });
      return page.viewport(innerWidth, innerHeight);
    },
  };
}

export async function openThreadLineage() {
  const toggle = page.getByRole("button", { name: "Toggle thread details panel", exact: true });
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  const details = page.getByRole("region", { name: "Thread details", exact: true });
  await expect.element(details).toHaveAttribute("data-density", "full");
  await expect
    .element(details.getByRole("button", { name: "Thread details", exact: true }))
    .toHaveAttribute("aria-expanded", "true");
  const lineage = details.getByRole("region", { name: /^Lineage\b/ });
  await expect.element(lineage).toBeVisible();
  return lineage;
}

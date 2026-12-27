import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../../test/render";
import { LocalEnvironmentSetting } from "./LocalEnvironmentSetting";

it.each(["foreground", "background"] as const)(
  "confirms a change from %s before restarting",
  async (mode) => {
    const change = vi.fn(async () => {});
    const local = vi.fn(async () => {});
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      setLocalEnvironmentEnabled: local,
      getLocalServerMode: () => mode,
      setKeepAliveOnClientExit: change,
      getLocalEnvironmentBootstraps: () => [],
    });
    await using screen = await render(<LocalEnvironmentSetting />);
    const toggle = screen.getByRole("switch", { name: "Keep server running on exit" });
    await expect.element(toggle).toHaveAttribute("aria-checked", String(mode === "background"));
    await toggle.click();
    await expect.element(page.getByText(/Running agents and terminals will stop/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(change).not.toHaveBeenCalled();
    await toggle.click();
    await page.getByRole("button", { name: "Restart and apply" }).click();
    expect(change).toHaveBeenCalledWith(mode === "foreground");
    expect(local).not.toHaveBeenCalled();
  },
);

it("leaves an independently started service outside desktop process controls", async () => {
  using _bridge = stubGlobal("desktopBridge", {
    getLocalEnvironmentEnabled: () => false,
    setLocalEnvironmentEnabled: vi.fn(),
    getLocalServerMode: () => "service",
    setKeepAliveOnClientExit: vi.fn(),
    getLocalEnvironmentBootstraps: () => [],
  });
  await using screen = await render(<LocalEnvironmentSetting />);
  await expect.element(screen.getByText(/A separate server is running/)).toBeVisible();
  expect(screen.container.querySelector('[role="switch"]')).toBeNull();
});

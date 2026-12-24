import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { HostedEmptyState } from "~/components/HostedEmptyState";
import { V2WindowControls } from "../host/V2WindowControls";
import { resolveV2Host } from "../host/useV2Host";

describe("V2 workspace", () => {
  it("reserves macOS controls and exposes custom buttons only on Windows without an overlay", () => {
    const windowControl = async () => {};
    expect(resolveV2Host(undefined, "MacIntel", 0)).toEqual({
      kind: "web",
      reserveTrafficLights: false,
    });
    expect(resolveV2Host({ windowControl }, "MacIntel", 52)).toEqual({
      kind: "electron",
      reserveTrafficLights: true,
    });
    expect(resolveV2Host({ windowControl }, "Win32", 32).windowControl).toBeUndefined();
    expect(resolveV2Host({ windowControl }, "Win32", 0).windowControl).toBe(windowControl);
  });

  it("routes Windows fallback buttons through the desktop bridge", async () => {
    const control = vi.fn(async () => {});
    await using screen = await render(<V2WindowControls windowControl={control} />);
    for (const name of ["Minimize", "Maximize", "Close"]) {
      await screen.getByRole("button", { name }).click();
    }
    expect(control.mock.calls).toEqual([["minimize"], ["toggle-maximize"], ["close"]]);
  });

  it("pairs at first launch without inventing a local host or an example session", async () => {
    await using screen = await render(<HostedEmptyState />);
    await expect.element(screen.getByText("No computer connected")).toBeVisible();
    await screen.getByRole("button", { name: "Add pairing link" }).click();
    const dialog = page.getByRole("dialog", { name: "Add Environment" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByLabelText("Host", { exact: true })).toHaveValue("");
    await dialog
      .getByLabelText("Host", { exact: true })
      .fill("http://example.test:3773/#token=ABCDEF12");
    await expect.element(dialog.getByLabelText("Pairing code")).toHaveValue("ABCDEF12");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Add pairing link" }).click();
    await expect.element(dialog.getByLabelText("Pairing code")).toHaveValue("");
  });
});

import type { DesktopBridge } from "@raylane/contracts";
import { isMacPlatform, isWindowsPlatform } from "~/lib/utils";
import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";

export interface V2HostBridge {
  readonly kind: "web" | "electron";
  readonly reserveTrafficLights: boolean;
  readonly windowControl?: NonNullable<DesktopBridge["windowControl"]>;
}

/** Native title bars take precedence. The browser never supplies process or window controls. */
export function resolveV2Host(
  bridge: Pick<DesktopBridge, "windowControl"> | undefined,
  platform: string,
  titlebarHeight: number,
): V2HostBridge {
  if (!bridge) return { kind: "web", reserveTrafficLights: false };
  return {
    kind: "electron",
    reserveTrafficLights: isMacPlatform(platform),
    ...(isWindowsPlatform(platform) && titlebarHeight === 0 && bridge.windowControl
      ? { windowControl: bridge.windowControl }
      : {}),
  };
}

export function useV2Host(): V2HostBridge {
  const height = useNativeTitlebarHeight();
  return resolveV2Host(window.desktopBridge, navigator.platform, height);
}

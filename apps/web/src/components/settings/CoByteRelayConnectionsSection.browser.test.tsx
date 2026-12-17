import type {
  DesktopRelayConnectionSummary,
  DesktopRelayConnectorEvent,
  DesktopRelayTransportInput,
} from "@cobyte/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { CoByteRelayConnectionsSection } from "./CoByteRelayConnectionsSection";

it("shows the active route, standby outage and rate, and updates only the chosen preference", async () => {
  let connection: DesktopRelayConnectionSummary = {
    connectionId: "fixture",
    deviceId: "remote",
    endpointOrigin: "https://relay.example",
    transportMode: "webrtc",
    hasRouteToken: true,
    label: "Fixture host",
    phase: "connected",
    lanDirectEnabled: true,
    webRtcEnabled: true,
    relayReachable: false,
    latencyMs: 27,
    bytesPerSecond: 2048,
    persisted: true,
    environmentId: null,
    serverVersion: null,
    access: "chat",
    sas: null,
    lastSeen: null,
    lastError: null,
    reconnectAttempt: 0,
    outboxCount: 0,
    streamingThreadId: null,
    shellSeq: 0,
    projectCount: 0,
    threadCount: 0,
    runningThreadCount: 0,
  };
  let listener: ((event: DesktopRelayConnectorEvent) => void) | undefined;
  const configureTransports = vi.fn(async (input: DesktopRelayTransportInput) => {
    connection = {
      ...connection,
      ...input,
      transportMode: input.webRtcEnabled ? "webrtc" : "relay",
      relayReachable: true,
    };
    listener?.({ type: "connection-updated", connection });
    return connection;
  });
  vi.stubGlobal("desktopBridge", {
    relayConnector: {
      listConnections: async () => [connection],
      configureTransports,
      onEvent: (onEvent: (event: DesktopRelayConnectorEvent) => void) => {
        listener = onEvent;
        return () => {
          listener = undefined;
        };
      },
    },
  });
  try {
    await using screen = await render(<CoByteRelayConnectionsSection />);
    await expect.element(screen.getByText("WebRTC E2EE")).toBeVisible();
    await expect.element(screen.getByText("27 ms")).toBeVisible();
    await expect.element(screen.getByText("2.00 KB/s")).toBeVisible();
    await expect.element(screen.getByText("Standby relay offline")).toBeVisible();
    const disableLan = screen.getByRole("button", { name: "Disable LAN direct" });
    configureTransports.mockRejectedValueOnce(new Error("Preference rejected"));
    await disableLan.click();
    await expect.element(disableLan).toBeEnabled();
    await expect.element(screen.getByText("Standby relay offline")).toBeVisible();
    await disableLan.click();
    expect(configureTransports).toHaveBeenCalledTimes(2);
    expect(configureTransports).toHaveBeenCalledWith({
      connectionId: "fixture",
      lanDirectEnabled: false,
      webRtcEnabled: true,
    });
    await expect.element(screen.getByText("Standby relay offline")).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Disable WebRTC" }).click();
    expect(configureTransports).toHaveBeenCalledWith({
      connectionId: "fixture",
      lanDirectEnabled: false,
      webRtcEnabled: false,
    });
    await expect.element(screen.getByText("Relay E2EE")).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
  }
});

import { installIosRtc } from "./iosRtc";

// This entry runs only in the app's isolated, non-navigable transport view.
const host = globalThis as typeof globalThis & {
  webkit: { messageHandlers: { raylaneRtc: { postMessage(message: unknown): void } } };
  raylaneRtc: ReturnType<typeof installIosRtc>;
};
const channel = host.webkit.messageHandlers.raylaneRtc;
host.raylaneRtc = installIosRtc((message) => channel.postMessage(message));
channel.postMessage({ type: "rtc.ready" });

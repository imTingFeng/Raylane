import { installIosRtc } from "./iosRtc";

// This entry runs only in the app's isolated, non-navigable transport view.
const host = globalThis as typeof globalThis & {
  webkit: { messageHandlers: { cobyteRtc: { postMessage(message: unknown): void } } };
  cobyteRtc: ReturnType<typeof installIosRtc>;
};
const channel = host.webkit.messageHandlers.cobyteRtc;
host.cobyteRtc = installIosRtc((message) => channel.postMessage(message));
channel.postMessage({ type: "rtc.ready" });

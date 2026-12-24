import { decodeRemoteReply } from "@raylane/surface-bridge/transport";
import { MainThreadRtcBridge, type RtcWorkerNotice } from "./rtcBridge";

/** WebKit messages support JSON values but cannot transfer the worker's ArrayBuffer. */
export function installIosRtc(
  post: (message: unknown) => void,
  createPeer?: ConstructorParameters<typeof MainThreadRtcBridge>[1],
) {
  const bridge = new MainThreadRtcBridge(
    (action) => {
      if (action.type === "rtc.response" && action.body) {
        post({ ...action, body: decodeRemoteReply(new Uint8Array(action.body)) });
      } else {
        post(action);
      }
    },
    createPeer,
    (id) => post({ type: "rtc.started", id }),
  );
  return (notice: RtcWorkerNotice) => bridge.handle(notice);
}

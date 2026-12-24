import { thrownErrorMessage } from "@raylane/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@raylane/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@raylane/contracts";
import { useGT } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { useStableCallback } from "./useStableCallback";

/** Renaming also works on a loaded thread outside the current sidebar snapshot. */
export function useRenameThread() {
  const gt = useGT();
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  return useStableCallback(async (ref: ScopedThreadRef, title: string) => {
    const result = await update({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, title },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Failed to rename thread"),
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
        }),
      );
    }
  });
}

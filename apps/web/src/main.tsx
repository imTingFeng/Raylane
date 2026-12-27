import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "./index.css";

import { trackKeyboardLayout } from "./keyboardLayout";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

const stopTrackingKeyboardLayout = trackKeyboardLayout();
import.meta.hot?.dispose(stopTrackingKeyboardLayout);

// Scopes the Raylane paper palette; set before first paint so no V2 colors flash.
document.documentElement.classList.add("raylane-ui");

const router = startAppServices();

function ClientReady() {
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- Acknowledge the mounted renderer to the native rollback timer.
  React.useEffect(() => {
    if (document.querySelector('meta[name="raylane-ui"]'))
      window.dispatchEvent(new Event("raylane-ui-ready"));
  }, []);
  return null;
}

const app = (
  <>
    <AppRoot router={router} />
    <ClientReady />
  </>
);

export const startup = router
  .load()
  .then(whenLocaleReady)
  .then(() => {
    // Route chunk failures resolve router.load() and surface later through the error boundary.
    if (chunkLoadState.reloadScheduled) return;
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>{app}</React.StrictMode>,
    );
  })
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    throw error;
  });

import "./browserPolyfills";
import "./i18n/initializeI18n";
import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "./index.css";

import { trackKeyboardLayout } from "@t3tools/shared/keyboardLayout";
import { ConnectProvidersRoot, useConnectProviders } from "./cloud/connectProviderContext";
import { providerHasRelay } from "./cloud/connectProviders";
import {
  hasClerkPublicConfig,
  hasCloudPublicConfig,
  resolveCloudPublicConfig,
} from "./cloud/publicConfig";
import { isElectron } from "./env";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { preloadConnectOnboardingDialog } from "./components/cloud/ConnectOnboardingDialogHost";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

const stopTrackingKeyboardLayout = trackKeyboardLayout();
import.meta.hot?.dispose(stopTrackingKeyboardLayout);

const router = startAppServices();

// MT Code keeps the fork's connect-provider Clerk gate (the key may come from an
// embedded provider at runtime), but the Clerk runtime itself is a split chunk
// like upstream: nothing Clerk-related sits in the startup graph for local-mode
// users.
const ConnectClerkGate = React.lazy(() => import("./components/clerk/ConnectClerkGate"));

// Env vars first, then the desktop build's bundled Connect deployment (upstream #51174).
const cloudConfig = resolveCloudPublicConfig();
const configuredClerkPublishableKey = cloudConfig.clerkPublishableKey ?? undefined;
const configuredClerkEnabled = hasClerkPublicConfig(cloudConfig);

function ClerkGate({ children }: { readonly children: React.ReactNode }) {
  const { embedded } = useConnectProviders();
  const publishableKey = embedded?.clerkPublishableKey ?? configuredClerkPublishableKey;
  const enableClerk = Boolean(publishableKey && (embedded || configuredClerkEnabled));
  const wrapRelay = Boolean(embedded && providerHasRelay(embedded));

  if (!enableClerk || !publishableKey) {
    return children;
  }

  return (
    <React.Suspense fallback={null}>
      <ConnectClerkGate
        key={embedded?.id ?? "clerk"}
        publishableKey={publishableKey}
        wrapRelay={wrapRelay}
      >
        {children}
      </ConnectClerkGate>
    </React.Suspense>
  );
}

const app = <AppRoot router={router} />;

// When Clerk is configured statically, resolve its chunk before the first
// commit too, so the boot splash holds until real UI paints (same reasoning as
// the route chunks below). An embedded provider that enables Clerk later goes
// through the gate's Suspense boundary instead.
const clerkGateModule = configuredClerkEnabled
  ? import("./components/clerk/ConnectClerkGate")
  : null;

const initialRouteLoad = router.load();
if (isElectron) {
  // Preload the /_chat route chunk while Electron's root auth check waits on the local server.
  const chatRoute = router.routesById["/_chat"];
  const { matchedRoutes } = router.getMatchedRoutes(router.state.location.pathname);
  if (matchedRoutes.includes(chatRoute)) {
    void router.loadRouteChunk(chatRoute)?.catch(() => undefined);
  }
}

// React's first commit clears the #root boot splash, so resolve the Clerk gate and the
// initial route chunks first; the splash then holds until real UI paints.
export const startup = Promise.all([
  clerkGateModule,
  hasCloudPublicConfig(cloudConfig)
    ? preloadConnectOnboardingDialog().catch(() => undefined)
    : null,
  // Chained so settings have usually hydrated; English resolves without a chunk load.
  initialRouteLoad.then(whenLocaleReady),
])
  .then(() => {
    // A route chunk failure still resolves router.load(): the error is parked in
    // the lazy component and surfaces through the route error boundary.
    if (chunkLoadState.reloadScheduled) return;
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        <ConnectProvidersRoot>
          <ClerkGate>{app}</ClerkGate>
        </ConnectProvidersRoot>
      </React.StrictMode>,
    );
  })
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    // bootstrap.ts renders the (MT Code branded) boot error page from this rejection.
    throw error;
  });

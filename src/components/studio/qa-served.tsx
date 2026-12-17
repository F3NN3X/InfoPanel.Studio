import { createContext, useContext, useEffect, useState } from "react";
import type { StatusServer } from "./status-bar";

/**
 * Whether the server serves Widget QA (`?qa`): a debug tool, served in debug mode only (sidegrid-server's gate). The desktop app knows the
 * running server's mode, as Settings › Diagnostics reads it; a browser reads it from `/api/health` (`qa`).
 */
export function useQaProbe(server: StatusServer): boolean {
  const [served, setServed] = useState(false);
  const browser = server.kind === "browser";
  useEffect(() => {
    if (!browser) return;
    let live = true;
    void fetch("/api/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (h: { qa?: unknown } | null) => live && setServed(h?.qa === true),
        () => undefined
      );
    return () => {
      live = false;
    };
  }, [browser]);
  return server.kind === "desktop" ? server.debug === true : served;
}

/** What the studio found (`useQaProbe`), for the "Check in Widget QA" actions deep in its pages; none without a provider. */
export const QaServedContext = createContext(false);
export const useQaServed = (): boolean => useContext(QaServedContext);

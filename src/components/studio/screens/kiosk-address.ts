import { DEFAULT_SERVER_PORT } from "@/lib/dashboard-server";
import { isTauri } from "@/lib/desktop";

/** The address kiosks reach this dashboard at: this page's own in a browser, the local server from the desktop app. */
export const serverOrigin = () => (isTauri() ? `http://127.0.0.1:${DEFAULT_SERVER_PORT}` : window.location.origin);

/** The address a kiosk opens: the dashboard's origin with `?kiosk=1` (it follows "When the app opens"). */
export const kioskAddress = (origin: string): string => `${origin.replace(/\/+$/, "")}/?kiosk=1`;

// What Ctrl K's Screens entries do. Loaded when one runs, so the studio's first chunk doesn't carry it.
import type { ShowToast } from "@/components/ui/toast";
import type { HistorySetter } from "@/hooks/use-config-history";
import type { DashboardConfig } from "@/lib/layout";
import { moveProfile } from "@/lib/screens/order";
import { withLaunch } from "../screens-model";
import { kioskAddress, serverOrigin } from "./kiosk-address";

/** "Always open screen: …": the app opens on it whatever the window size. */
export function alwaysOpen(setConfig: HistorySetter, config: Pick<DashboardConfig, "profiles">, id: string, toast: ShowToast): void {
  setConfig((c) => withLaunch(c, id));
  toast(`The app now always opens ${config.profiles.find((p) => p.id === id)?.name ?? "it"}`);
}

/** "Move screen earlier / later": one place in the list. */
export const moveScreen = (setConfig: HistorySetter, id: string, by: -1 | 1): void => setConfig((c) => moveProfile(c, id, by));

/** Copy the generic kiosk address; the toast says if the clipboard refused. */
export function copyKioskAddress(toast: ShowToast): void {
  const address = kioskAddress(serverOrigin());
  navigator.clipboard.writeText(address).then(
    () => toast("Kiosk link copied"),
    () => toast(`Could not copy. The link is ${address}`),
  );
}

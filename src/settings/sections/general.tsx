import { useEffect, useState } from "react";
import { ZOOMS } from "@/app-window/zoom";
import { setupStatusText, type SetupClient } from "@/lib/setup-request";
import { useSetupRequest } from "@/lib/use-setup-request";
import { ipc } from "../ipc";
import { useStore } from "../store";
import type { BrowserKind } from "../types";
import { Button } from "@/components/ui/button";
import { Card, Fold, Group, Row, Segmented, SwitchRow } from "../ui";

const RUN_SETUP_HINT = "Checks the link to your data source (InfoPanel or Rust Panel) and its Data API again. Your screens are kept.";
const setupClient: SetupClient = { request: ipc.runSetup, state: ipc.setupState };

export function GeneralSection() {
  const { settings, save, setZoom } = useStore();
  const inBrowser = settings.openStudioIn !== "appWindow";
  const { request: setupRequest, start: startSetup } = useSetupRequest(setupClient);
  const setupStatus = setupStatusText(setupRequest);
  // Read only when it matters; a failed read shows no hint rather than a wrong one.
  const [browserKind, setBrowserKind] = useState<BrowserKind>("unknown");
  useEffect(() => {
    if (settings.openStudioIn !== "defaultBrowser") return;
    let alive = true;
    ipc.defaultBrowserKind().then(
      (kind) => alive && setBrowserKind(kind),
      () => {}
    );
    return () => {
      alive = false;
    };
  }, [settings.openStudioIn]);
  return (
    <>
      <Group title="Startup">
        <Card>
          <Row id="run-setup" label="Run setup" hint={setupStatus?.text ?? RUN_SETUP_HINT}>
            <Button onClick={startSetup}>{setupStatus?.retry ? setupStatus.label : "Run setup"}</Button>
          </Row>
          <SwitchRow id="start-at-login" label="Start at login" hint="Starts in the tray so the kiosk has a server after a reboot" checked={settings.startAtLogin} onChange={(v) => void save("startAtLogin", v)} />
          <SwitchRow
            id="open-studio"
            label="Open the studio on launch"
            hint={inBrowser ? "The studio opens in your browser, so with Start at login on, every login opens a new browser window." : undefined}
            checked={settings.openStudioOnLaunch}
            onChange={(v) => void save("openStudioOnLaunch", v)}
          />
          <SwitchRow
            id="start-server"
            label="Start the server on launch"
            hint={settings.startServer ? undefined : "Off: start it yourself from Server. The kiosk can't connect until then."}
            checked={settings.startServer}
            onChange={(v) => void save("startServer", v)}
          />
        </Card>
      </Group>

      <Group title="Window">
        <Card>
          <SwitchRow
            id="close-to-tray"
            label="Close to tray"
            hint={settings.closeToTray ? undefined : "Closing the window quits the app and stops the kiosk server."}
            checked={settings.closeToTray}
            onChange={(v) => void save("closeToTray", v)}
          />
          <SwitchRow id="remember-bounds" label="Remember window size and position" checked={settings.rememberBounds} onChange={(v) => void save("rememberBounds", v)} />
          <Row
            id="open-studio-in"
            label="Open the studio in"
            hint={
              settings.openStudioIn === "defaultBrowser" && browserKind === "other"
                ? "Your default browser isn't Chromium-based, so the preview may differ slightly from InfoPanel."
                : inBrowser
                  ? "The app then runs no window of its own for the studio; Settings and the kiosk view stay in the app."
                  : undefined
            }
          >
            <select
              aria-label="Open the studio in"
              className="h-7.5 cursor-pointer rounded-lg border border-s-input-line bg-s-input px-2.5 text-caption text-s-t1"
              value={settings.openStudioIn}
              onChange={(e) => void save("openStudioIn", e.target.value)}
            >
              <option value="appWindow">App window</option>
              <option value="edgeApp">Microsoft Edge (app mode)</option>
              <option value="defaultBrowser">Default browser</option>
            </select>
          </Row>
        </Card>
      </Group>

      <Group title="Appearance">
        <Card className="divide-y-0 pb-4.5">
          <Row id="zoom" label="App zoom" hint="Ctrl + zooms in, Ctrl − out, Ctrl 0 resets. Doesn't change the kiosk." />
          <div className="px-4.5">
            <Segmented
              label="App zoom"
              mono
              stretch
              options={ZOOMS.map((z) => ({ value: z, label: `${z}%` }))}
              value={settings.zoom}
              onChange={(z) => void setZoom(z)}
            />
          </div>
        </Card>
      </Group>

      <Fold title="Memory" rows={["studio-refresh", "release-hidden-studio", "reduce-unfocused-animation"]}>
        <Row id="studio-refresh" label="Refresh the studio" hint="Reloads the Studio page after saving, to give back memory. Only while the window isn't focused.">
          <select
            aria-label="Refresh the studio"
            className="h-7.5 cursor-pointer rounded-lg border border-s-input-line bg-s-input px-2.5 text-caption text-s-t1"
            value={settings.studioRefresh}
            onChange={(e) => void save("studioRefresh", e.target.value)}
          >
            <option value="idle">When idle for 30 minutes</option>
            <option value="daily">Daily at 04:00</option>
            <option value="off">Off</option>
          </select>
        </Row>
        <Row id="release-hidden-studio" label="Release the hidden studio" hint="Closes its page to give back memory; it opens again from the tray in a moment.">
          <select
            aria-label="Release the hidden studio"
            className="h-7.5 cursor-pointer rounded-lg border border-s-input-line bg-s-input px-2.5 text-caption text-s-t1"
            value={settings.releaseHiddenStudio}
            onChange={(e) => void save("releaseHiddenStudio", e.target.value)}
          >
            <option value="after1m">After 1 minute</option>
            <option value="after10m">After 10 minutes</option>
            <option value="after60m">After an hour</option>
            <option value="never">Never</option>
          </select>
        </Row>
        <SwitchRow
          id="reduce-unfocused-animation"
          label="Reduce studio animation when unfocused"
          hint="After a minute in the background the studio's canvas drops to 5 frames a second and its effects pause."
          checked={settings.reduceUnfocusedAnimation}
          onChange={(v) => void save("reduceUnfocusedAnimation", v)}
        />
      </Fold>
    </>
  );
}

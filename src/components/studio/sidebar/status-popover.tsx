import { useEffect, useRef } from "react";
import type { ControlKiosk, ControlState } from "@/lib/control";
import type { DashboardConfig, MonitorProfile } from "@/lib/layout";
import { LiveContent } from "../live-popover";
import type { StudioStatus } from "../use-status-bar";
import DataApiPanel from "./data-api-panel";

export type StatusSection = "live" | "data-api";

/** The Live section's inputs: the kiosks, the screen they are controlled for, and the runtime state. */
export interface LiveSectionProps {
  profiles: MonitorProfile[];
  screen: MonitorProfile;
  control: ControlState | null;
  kiosks: readonly ControlKiosk[];
  /** Show the kiosk in this window. */
  onOpenKioskView: () => void;
}

interface StatusPopoverProps {
  /** The section the popover was opened at; it takes focus and scrolls into view. */
  section: StatusSection;
  live: LiveSectionProps;
  status: StudioStatus;
  config: DashboardConfig;
  onAddress: (url: string) => void;
  onClose: () => void;
  /** Leave for the Data sources page. */
  onOpenData: () => void;
}

/** The status card's popover content, in the sidebar's lazy chunk: Live, then the Data API, each under its own heading. */
export default function StatusPopover({ section, live, status, config, onAddress, onClose, onOpenData }: StatusPopoverProps) {
  const liveHeading = useRef<HTMLHeadingElement>(null);
  const apiHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    (section === "live" ? liveHeading : apiHeading).current?.focus();
  }, [section]);
  return (
    <>
      <section aria-labelledby="status-live-heading" data-help-article="kiosk">
        <LiveContent {...live} onClose={onClose} inCard headingRef={liveHeading} />
      </section>
      <section aria-labelledby="status-api-heading" className="mt-3 border-t border-ui-subtle pt-3" data-help-article="sensors">
        <DataApiPanel status={status} config={config} onAddress={onAddress} onOpenData={onOpenData} headingRef={apiHeading} />
      </section>
    </>
  );
}

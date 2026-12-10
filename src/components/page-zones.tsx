import { PlacementFrame } from "@/components/studio/placement-frame";
import { LivePlacement } from "@/components/studio/placement-content";
import { SCROLL_ROW_H, type Placement, type ProfileView } from "@/lib/layout";
import type { Appearance } from "@/lib/style-resolve";

interface PageZonesProps {
  profile: ProfileView;
  placements: Placement[];
  appearance?: Appearance;
  zoneId: boolean;
}

/** A page's uniform row template: equal fractions when it fills the screen, else fixed-height rows. */
export function uniformRows(profile: Pick<ProfileView, "rows">, fill: boolean): string {
  return fill ? `repeat(${profile.rows}, minmax(0, 1fr))` : `repeat(${profile.rows}, ${SCROLL_ROW_H}px)`;
}

/** A page's zones, each drawn as the kiosk draws a widget. */
export function PageZones({ profile, placements, appearance, zoneId }: PageZonesProps) {
  return (
    <>
      {placements
        .filter((p) => p.visible)
        .map((p) => (
          <LivePlacement key={p.id} placement={p} appearance={appearance}>
            {({ content, hasData, title, scope }) => (
              <PlacementFrame
                placement={p}
                profile={profile}
                studio={false}
                zoneId={zoneId}
                hasData={hasData}
                title={title}
                scope={scope}
              >
                {content}
              </PlacementFrame>
            )}
          </LivePlacement>
        ))}
    </>
  );
}

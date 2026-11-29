// What the page bar's screen icon and All pages read of the kiosks, and where a page dropped in the grid lands.
import { describe, expect, it } from "vitest";
import type { ControlKiosk, ControlState } from "@/lib/control";
import type { MonitorProfile } from "@/lib/layout";
import { gridDropIndex, kioskFacts, kioskLine } from "@/components/studio/page-strip-model";

const stored = (pages = 3, rotate?: MonitorProfile["rotate"]) =>
  ({ id: "p1", name: "Desk", rotate, pages: Array.from({ length: pages }, (_, i) => ({ id: `pg${i}`, name: `Page ${i + 1}`, placements: [] })) }) as unknown as MonitorProfile;
const control = (page: string, rotating: boolean | undefined, kiosks: Partial<ControlKiosk>[] = []): ControlState =>
  ({ profiles: { p1: { page, rotating } }, kiosks: kiosks.map((k, i) => ({ id: `k${i}`, profile: "p1", page, address: null, since: 0, ...k })) }) as unknown as ControlState;

describe("kioskFacts", () => {
  it("reads the page, the rotation and the displays from the control state", () => {
    const facts = kioskFacts(stored(), control("pg1", true, [{ display: "Panel 1" }, { display: "Panel 1" }, { profile: "other" }]));
    expect(facts).toMatchObject({ page: "pg1", rotating: true, canRotate: true, displays: 2, offline: false, shownOn: "Shown on Panel 1" });
  });

  it("falls back to the saved rotation, and to unnamed kiosks", () => {
    const facts = kioskFacts(stored(3, { enabled: true, seconds: 15 } as MonitorProfile["rotate"]), control("pg0", undefined, [{}, {}]));
    expect(facts.rotating).toBe(true);
    expect(facts.shownOn).toBe("Shown on the kiosks");
  });

  it("never rotates one page, and is offline without the server", () => {
    const facts = kioskFacts(stored(1), null);
    expect(facts).toMatchObject({ page: null, rotating: false, canRotate: false, offline: true });
  });
});

describe("kioskLine", () => {
  it("names the page and the rotation", () => {
    const s = stored(3, { enabled: true, seconds: 15 } as MonitorProfile["rotate"]);
    expect(kioskLine(s, kioskFacts(s, control("pg1", true)))).toBe("Kiosks show Page 2 · rotation every 15 s");
    expect(kioskLine(s, kioskFacts(s, control("pg1", false)))).toBe("Kiosks show Page 2 · rotation paused");
  });

  it("says so when no kiosk shows the screen", () => {
    const s = stored();
    expect(kioskLine(s, kioskFacts(s, null))).toBe("No kiosk shows this screen");
  });
});

describe("gridDropIndex", () => {
  // Two rows of three cards, 100 x 80 each.
  const cards = Array.from({ length: 6 }, (_, i) => ({ left: (i % 3) * 100, right: (i % 3) * 100 + 100, top: Math.floor(i / 3) * 80, bottom: Math.floor(i / 3) * 80 + 80 }));

  it("counts the cards before the pointer in reading order, without the dragged one", () => {
    expect(gridDropIndex(cards, 0, 5, 10)).toBe(0);
    expect(gridDropIndex(cards, 0, 160, 10)).toBe(1);
    expect(gridDropIndex(cards, 0, 290, 10)).toBe(2);
    // On the second row, every card of the first is before it.
    expect(gridDropIndex(cards, 0, 5, 100)).toBe(2);
    expect(gridDropIndex(cards, 5, 290, 100)).toBe(5);
  });
});

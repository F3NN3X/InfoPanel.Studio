// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AlertLayer } from "@/components/alerts/alert-layer";
import { severityColor, WARNING_COLOR } from "@/components/alerts/alert-model";
import type { ActiveAlert } from "@/lib/alerts";
import { loadPack } from "@/looks/pack-load";
import { registerSamplePacks, unregisterSamplePacks } from "../../fixtures/packs/sample";

// the sample packs (test data: the app ships none) stand in for the packs this file draws
beforeAll(() => registerSamplePacks());
afterAll(() => unregisterSamplePacks());

/** A colour as the DOM reads it back (`rgb(r, g, b)`, or the hex as set) in `#rrggbb`. */
const hex = (value: string) => {
  const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(value);
  return m ? `#${m.slice(1).map((v) => Number(v).toString(16).padStart(2, "0")).join("")}` : value.toLowerCase();
};

// L25: the alert cards wear the screen's pack colours through the layer's vars (index.css draws them); Classic's layer has none.
const alert: ActiveAlert = {
  id: "a",
  ruleId: "r",
  name: "Alert a",
  severity: "warning",
  text: "body",
  startedAt: 1000,
  acknowledged: false,
  display: { style: "toast", position: "top-right", backdrop: "none", size: "m", seconds: 10 },
};

afterEach(cleanup);

describe("the alert layer's chrome", () => {
  it("carries the worn pack's surface, text and edge once the pack has loaded", async () => {
    render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId="paper" />);
    const layer = document.querySelector<HTMLElement>("[data-alert-layer]")!;
    expect(layer.hasAttribute("data-pack-chrome")).toBe(false);
    await waitFor(() => expect(layer.hasAttribute("data-pack-chrome")).toBe(true));
    for (const name of ["--pack-chrome-fill", "--pack-chrome-ink", "--pack-chrome-edge"]) expect(layer.style.getPropertyValue(name)).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("carries nothing for Classic or a Look that is not a pack", async () => {
    for (const lookId of [undefined, "classic", "nope"]) {
      render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId={lookId} />);
      await new Promise((r) => setTimeout(r, 20));
      const layer = document.querySelector<HTMLElement>("[data-alert-layer]")!;
      expect(layer.hasAttribute("data-pack-chrome")).toBe(false);
      expect(layer.style.getPropertyValue("--pack-chrome-fill")).toBe("");
      cleanup();
    }
  });
});

// look.json `layouts.alert`: a pack that names `slab` draws the kit's tone slab cards; every other pack keeps the standard card.
describe("the alert layout", () => {
  it("is the tone slab under a pack that names it, in the Look's tone for the severity", async () => {
    render(<AlertLayer alerts={[alert, { ...alert, id: "b", severity: "critical", display: { ...alert.display, position: "bottom-left" } }]} onAck={() => {}} lookId="cyberspec" />);
    await waitFor(() => expect(document.querySelector("[data-part=alert][data-layout=slab]")).not.toBeNull());
    const cards = [...document.querySelectorAll<HTMLElement>("[data-part=alert]")];
    expect(cards.map((c) => c.dataset.severity).sort()).toEqual(["critical", "warning"]);
    const warning = cards.find((c) => c.dataset.severity === "warning")!;
    expect(warning.textContent).toContain("// Caution");
    // the live region and the keyboard path stay the standard card's
    expect(warning.querySelector("[role=alert]")).not.toBeNull();
    expect(warning.querySelector("button.alert-dismiss")).not.toBeNull();
  });

  it("stays the standard card under a pack that names none", async () => {
    render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId="paper" />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    expect(document.querySelector("[data-part=alert]")!.hasAttribute("data-layout")).toBe(false);
  });
});

// Owner call 2026-11-28: the layer is set in the pack's font, and the warning banner wears the Look's warn tone (else the app's amber).
describe("the alert layer under a pack", () => {
  const banner: ActiveAlert = { ...alert, id: "w", display: { ...alert.display, style: "banner", position: "top" } };

  it("sets the cards in the pack's font, and Classic's layer in the page's", async () => {
    render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId="paper" />);
    const layer = document.querySelector<HTMLElement>("[data-alert-layer]")!;
    await waitFor(() => expect(layer.style.fontFamily).toContain("pack-paper"));
    cleanup();
    render(<AlertLayer alerts={[alert]} onAck={() => {}} />);
    expect(document.querySelector<HTMLElement>("[data-alert-layer]")!.style.fontFamily).toBe("");
  });

  it("draws the warning banner in the Look's warn tone, or the screen's variant's, its text the pack's", async () => {
    const pack = (await loadPack("cyberspec"))!;
    const want = pack.chrome!.banner()!;
    render(<AlertLayer alerts={[banner]} onAck={() => {}} lookId="cyberspec" />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    const card = document.querySelector<HTMLElement>("[data-part=alert]")!;
    expect(hex(card.style.background)).toBe(want.fill.toLowerCase());
    expect(hex(card.style.getPropertyValue("--alert-tone"))).toBe(want.tone.toLowerCase());
    expect(hex(card.style.color)).toBe(want.title.toLowerCase());
    cleanup();
    render(<AlertLayer alerts={[banner]} onAck={() => {}} lookId="cyberspec" screen={{ warn: "#E3E3E3" }} />);
    await waitFor(() => expect(hex(document.querySelector<HTMLElement>("[data-part=alert]")!.style.getPropertyValue("--alert-tone"))).toBe("#e3e3e3"));
  });

  it("keeps the app's amber without a pack, and on a banner that is not a warning", async () => {
    render(<AlertLayer alerts={[banner]} onAck={() => {}} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector<HTMLElement>("[data-part=alert]")!.style.getPropertyValue("--alert-tone")).toBe(WARNING_COLOR);
    cleanup();
    render(<AlertLayer alerts={[{ ...banner, severity: "info" }]} onAck={() => {}} lookId="cyberspec" />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    expect(document.querySelector<HTMLElement>("[data-part=alert]")!.style.background).toBe("");
  });
});

// Owner call 2026-11-28 (chrome follows the worn theme): the cards take the screen's accent, warn and crit (a variant's, the user's)
// over the Look's, and a warning toast under a pack takes the warn tone as the banner does, else the app's amber.
describe("the alert layer as the screen wears its pack", () => {
  const card = (severity: string) => document.querySelector<HTMLElement>(`[data-part=alert][data-severity=${severity}]`)!;

  it("draws Cyberspec's info slab in the screen's accent (Ice), not the Look's crimson", async () => {
    const chrome = (await loadPack("cyberspec"))!.chrome!;
    const ice = chrome.at({ accent: "#41D9F8" });
    render(<AlertLayer alerts={[{ ...alert, severity: "info" }]} onAck={() => {}} lookId="cyberspec" screen={{ accent: "#41D9F8" }} />);
    await waitFor(() => expect(card("info")).not.toBeNull());
    expect(hex(card("info").style.background)).toBe(ice.tones.info.fill.toLowerCase());
    expect(hex(card("info").style.background)).not.toBe(chrome.tones.info.fill.toLowerCase());
    expect(card("info").style.boxShadow.toLowerCase()).toContain("#41d9f8");
  });

  it("draws the critical slab in the screen's crit", async () => {
    render(<AlertLayer alerts={[{ ...alert, severity: "critical" }]} onAck={() => {}} lookId="cyberspec" screen={{ crit: "#DDDDDD" }} />);
    await waitFor(() => expect(card("critical")).not.toBeNull());
    expect(card("critical").style.boxShadow.toLowerCase()).toContain("#dddddd");
  });

  it("draws a warning toast in the Look's warn on its tint under a pack without slabs, and the screen's warn when it sets one", async () => {
    const chrome = (await loadPack("paper"))!.chrome!;
    const want = chrome.card("warning")!;
    render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId="paper" />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    const toast = document.querySelector<HTMLElement>("[data-part=alert]")!;
    expect(hex(toast.style.getPropertyValue("--alert-tone"))).toBe(want.tone.toLowerCase());
    expect(hex(toast.style.background)).toBe(want.fill.toLowerCase());
    expect(hex(toast.style.color)).toBe(want.title.toLowerCase());
    cleanup();
    const own = chrome.at({ warn: "#B45309" }).card("warning")!;
    render(<AlertLayer alerts={[alert]} onAck={() => {}} lookId="paper" screen={{ warn: "#B45309" }} />);
    await waitFor(() => expect(hex(document.querySelector<HTMLElement>("[data-part=alert]")!.style.getPropertyValue("--alert-tone"))).toBe(own.tone.toLowerCase()));
  });

  it("draws an info and a critical toast in the screen's accent and crit on their tints under a pack without slabs", async () => {
    const chrome = (await loadPack("paper"))!.chrome!.at({ accent: "#1D4ED8", crit: "#B91C1C" });
    const two = [{ ...alert, id: "i", severity: "info" as const }, { ...alert, id: "c", severity: "critical" as const, display: { ...alert.display, position: "bottom-left" as const } }];
    render(<AlertLayer alerts={two} onAck={() => {}} lookId="paper" screen={{ accent: "#1D4ED8", crit: "#B91C1C" }} />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    for (const severity of ["info", "critical"] as const) {
      const want = chrome.card(severity)!;
      const card = document.querySelector<HTMLElement>(`[data-alert-id=${severity[0]}]`)!;
      // the edge and its glow (happy-dom keeps a border colour that was a var() when it changes; the glow reads the same colour)
      expect(card.style.boxShadow.toLowerCase(), severity).toContain(want.tone.toLowerCase());
      expect(hex(card.style.background), severity).toBe(want.fill.toLowerCase());
    }
  });

  it("keeps the app's colours on every toast under Classic, its card the theme's", async () => {
    render(<AlertLayer alerts={[alert, { ...alert, id: "i", severity: "info", display: { ...alert.display, position: "bottom-left" } }]} onAck={() => {}} screen={{ warn: "#B45309", accent: "#1D4ED8" }} />);
    await new Promise((r) => setTimeout(r, 20));
    const classic = document.querySelector<HTMLElement>("[data-alert-id=a]")!;
    expect(classic.style.getPropertyValue("--alert-tone")).toBe(WARNING_COLOR);
    expect(classic.style.background).toBe("");
    const info = document.querySelector<HTMLElement>("[data-alert-id=i]")!;
    expect(info.style.getPropertyValue("--alert-tone")).toBe(severityColor("info"));
    expect(info.style.background).toBe("");
  });
});

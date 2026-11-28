// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AlertLayer } from "@/components/alerts/alert-layer";
import { WARNING_COLOR } from "@/components/alerts/alert-model";
import type { ActiveAlert } from "@/lib/alerts";
import { loadPack } from "@/looks/pack-load";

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
    expect(hex(card.style.borderColor)).toBe(want.tone.toLowerCase());
    expect(hex(card.style.color)).toBe(want.title.toLowerCase());
    cleanup();
    render(<AlertLayer alerts={[banner]} onAck={() => {}} lookId="cyberspec" warn="#E3E3E3" />);
    await waitFor(() => expect(hex(document.querySelector<HTMLElement>("[data-part=alert]")!.style.borderColor)).toBe("#e3e3e3"));
  });

  it("keeps the app's amber without a pack, and on a banner that is not a warning", async () => {
    render(<AlertLayer alerts={[banner]} onAck={() => {}} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector<HTMLElement>("[data-part=alert]")!.style.borderColor).toBe(WARNING_COLOR);
    cleanup();
    render(<AlertLayer alerts={[{ ...banner, severity: "info" }]} onAck={() => {}} lookId="cyberspec" />);
    await waitFor(() => expect(document.querySelector("[data-alert-layer]")!.hasAttribute("data-pack-chrome")).toBe(true));
    expect(document.querySelector<HTMLElement>("[data-part=alert]")!.style.background).toBe("");
  });
});

// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DynamicIsland } from "@/components/island/dynamic-island";
import type { ActiveAlert } from "@/lib/alerts";
import { createIslandBus } from "@/lib/island/bus";
import { ISLAND_DEFAULTS } from "@/lib/island/config";
import { registerSamplePacks, unregisterSamplePacks } from "../../fixtures/packs/sample";

// the sample packs (test data: the app ships none) stand in for the packs this file draws
beforeAll(() => registerSamplePacks());
afterAll(() => unregisterSamplePacks());

// look.json `layouts.island`: under a pack that names `slab` the island squares its pill, cuts a corner and opens a notice as the
// kit's tone slab; under any other Look it is the standard pill.
const alert: ActiveAlert = {
  id: "a",
  ruleId: "r",
  name: "Deck overheating",
  severity: "critical",
  text: "Core at 96 %",
  startedAt: 1000,
  acknowledged: false,
  display: { style: "island", position: "top", backdrop: "none", size: "m", seconds: 10 },
};

afterEach(cleanup);

const draw = (lookId: string) =>
  render(<DynamicIsland config={{ ...ISLAND_DEFAULTS, motion: "off" }} alerts={[alert]} placement="absolute" page={{ width: 1920, height: 1080 }} skin={{ lookId }} bus={createIslandBus()} />);

describe("the island layout", () => {
  it("is the tone slab under a pack that names it", async () => {
    draw("cyberspec");
    await waitFor(() => expect(document.querySelector(".island[data-layout=slab]")).not.toBeNull());
    const island = document.querySelector<HTMLElement>(".island")!;
    expect(island.style.borderRadius).toBe("0px");
    expect(island.querySelector("[data-severity=critical]")?.textContent).toContain("Deck overheating");
    expect(island.getAttribute("role")).toBe("alert");
  });

  it("draws the notice's slab in the screen's own crit (a variant's), not the Look's", async () => {
    render(<DynamicIsland config={{ ...ISLAND_DEFAULTS, motion: "off" }} alerts={[alert]} placement="absolute" page={{ width: 1920, height: 1080 }} skin={{ lookId: "cyberspec", crit: "#DDDDDD" }} bus={createIslandBus()} />);
    await waitFor(() => expect(document.querySelector(".island [data-severity=critical]")).not.toBeNull());
    const mark = document.querySelector<HTMLElement>(".island [data-severity=critical] [data-wp-slab=accent]")!;
    expect(mark.style.getPropertyValue("--wp-slab-accent").toLowerCase()).toBe("#dddddd");
  });

  it("draws the standard pill's notice in the screen's crit where the pill wears the pack's card (the black tint), and in the app's colour under Classic", async () => {
    const mark = () => document.querySelector<HTMLElement>(".island span.shrink-0.rounded-full");
    render(<DynamicIsland config={{ ...ISLAND_DEFAULTS, tint: "black", motion: "off" }} alerts={[alert]} placement="absolute" page={{ width: 1920, height: 1080 }} skin={{ lookId: "paper", crit: "#B91C1C" }} bus={createIslandBus()} />);
    // the pill's accent, which its edge, badge and notice read (happy-dom keeps a colour property that was a var() when it changes)
    await waitFor(() => expect(document.querySelector<HTMLElement>(".island")!.style.getPropertyValue("--island-accent").toLowerCase()).toBe("#b91c1c"));
    expect(mark()).not.toBeNull();
    cleanup();
    draw("classic");
    await waitFor(() => expect(mark()).not.toBeNull());
    expect(mark()!.style.color).toBe("var(--alert-critical)");
  });

  it("stays the standard pill under a pack that names none", async () => {
    draw("paper");
    await new Promise((r) => setTimeout(r, 50));
    const island = document.querySelector<HTMLElement>(".island")!;
    expect(island.hasAttribute("data-layout")).toBe(false);
    expect(island.querySelector("[data-severity]")).toBeNull();
  });
});

import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { eachWidget, expect, installSamplePack, QA_PANEL, test } from "./fixtures";

// The token contract under a pack (docs/theming.md): every built-in widget on Widget QA (`?qa`, a widget at a time on its stage), wearing a
// light pack (Anime) and a dark pack (Cyberspec) at the screen level as a kiosk does (`look=`, resolved per widget by the kiosk's own parts). Read from computed
// styles: each card wears the Look's own card (so a light pack gives light cards and a dark pack dark ones), and its text and secondary
// text keep their contrast against the card colour. This is the check that a widget, a level's stale value or the resolution can no
// longer draw a dark card with the Look's navy text on a light pack.

/** The packs, their mode and the bar their ink is held to on their own cards (WCAG AA body text, and secondary text). */
const PACKS = [
  { id: "f3nn3x-anime", tone: "light" },
  { id: "cyberspec", tone: "dark" },
] as const;
const READABLE = { fg: 4.5, muted: 3 };

test.describe.configure({ mode: "parallel" });
// every widget at two spans, one after another: a hang guard, well clear of a slow runner
const SLOW = 240_000;

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  for (const { id } of PACKS) await installSamplePack(qa.base, id);
});
test.afterAll(() => qa.stop());

interface CardRead {
  module: string;
  span: string;
  mat: string;
  tone: string;
  look: string;
  /** Resolved colours (`rgb(...)`) the probe drew with: the card, its text and its secondary text. */
  card: string;
  fg: string;
  muted: string;
  fgRatio: number;
  mutedRatio: number;
}

/** Each QA frame's card (`<widget>@<span>`), its contract colours as the browser resolves them on the card, and their contrast. */
function readCards(): CardRead[] {
  const rgb = (s: string): number[] => (s.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]: number[]) => {
    const [x, y, z] = [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const ratio = (a: number[], b: number[]) => {
    const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  };
  // a colour with an alpha laid over the card, as it is painted
  const flat = (c: number[], under: number[]) => (c.length > 3 && c[3] < 1 ? c.slice(0, 3).map((v, i) => v * c[3] + under[i] * (1 - c[3])) : c.slice(0, 3));
  return [...document.querySelectorAll<HTMLElement>("figure[data-qa2-frame]")].flatMap((fig) => {
    const card = fig.querySelector<HTMLElement>('[data-part="card"]');
    if (!card) return [];
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;background:var(--w-card);color:var(--w-fg);border-color:var(--w-muted);border-style:solid";
    card.append(probe);
    const cs = getComputedStyle(probe);
    const cardRgb = rgb(cs.backgroundColor);
    const cardFlat = cardRgb.length > 3 && cardRgb[3] < 1 ? flat(cardRgb, [0, 0, 0]) : cardRgb.slice(0, 3);
    const fg = flat(rgb(cs.color), cardFlat);
    const muted = flat(rgb(cs.borderTopColor), cardFlat);
    const out: CardRead = {
      module: (fig.dataset.qa2Frame ?? "").split("@")[0],
      span: (fig.dataset.qa2Frame ?? "").split("@")[1] ?? "",
      mat: card.dataset.mat ?? "",
      tone: card.dataset.tone ?? "",
      look: card.dataset.look ?? "",
      card: cs.backgroundColor,
      fg: cs.color,
      muted: cs.borderTopColor,
      fgRatio: ratio(fg, cardFlat),
      mutedRatio: ratio(muted, cardFlat),
    };
    probe.remove();
    return [out];
  });
}

for (const pack of PACKS) {
  test(`every widget wears the ${pack.id} pack's own card, ${pack.tone}, with readable ink`, async ({ page }) => {
    test.setTimeout(SLOW);
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`${qa.base}/?qa&data=fixtures&panel=${QA_PANEL}&spans=2x2,4x4&look=${pack.id}&w=CpuMonitor`);
    await expect(page.locator(`[data-part="card"][data-look="${pack.id}"]`).first()).toBeAttached({ timeout: 20_000 });
    const cards = (await eachWidget(page, (_widget, on) => on.evaluate(readCards))).flat();
    expect(cards.length).toBeGreaterThan(50);

    // the Look's own card on every widget (its default or one of its materials), in the Look's mode
    const offLook = cards.filter((c) => c.look !== pack.id || !c.mat.startsWith(`look-${pack.id}`)).map((c) => `${c.module} ${c.span}: ${c.mat} (${c.look || "no Look"})`);
    expect(offLook, "cards that do not wear the Look").toEqual([]);
    const offTone = cards.filter((c) => c.tone !== pack.tone).map((c) => `${c.module} ${c.span}: ${c.tone}`);
    expect(offTone, `cards that are not ${pack.tone}`).toEqual([]);

    // its text and secondary text read on it
    const unreadable = cards
      .filter((c) => c.fgRatio < READABLE.fg || c.mutedRatio < READABLE.muted)
      .map((c) => `${c.module} ${c.span}: text ${c.fgRatio}:1, secondary ${c.mutedRatio}:1 on ${c.card}`);
    expect(unreadable, "cards whose ink does not read on them").toEqual([]);
  });
}

test("a screen that kept the theme card from before its Look wears the Look's card, with the Look's ink (the owner's screen)", async ({ page }) => {
  test.setTimeout(SLOW);
  // the level MyDefault has: the Look, plus the theme card a pick left behind
  const settings = encodeURIComponent(JSON.stringify({ lookId: "f3nn3x-anime", surface: "theme" }));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${qa.base}/?qa&data=fixtures&panel=${QA_PANEL}&spans=4x4&module=CpuMonitor,NetworkThroughput,FpsMonitor,WaveLink,Calendar,Weather&look=f3nn3x-anime&settings=${settings}&w=CpuMonitor`);
  await expect(page.locator('[data-part="card"][data-look="f3nn3x-anime"]').first()).toBeAttached({ timeout: 20_000 });
  const cards = (await eachWidget(page, (_widget, on) => on.evaluate(readCards))).flat();
  expect(cards.length).toBeGreaterThan(0);
  for (const c of cards) {
    expect(c.mat, c.module).toBe("look-f3nn3x-anime");
    expect(c.fgRatio, c.module).toBeGreaterThanOrEqual(READABLE.fg);
  }
});

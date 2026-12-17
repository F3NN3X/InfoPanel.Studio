import fs from "node:fs";
import path from "node:path";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { PACK_STYLES } from "../fixtures/packs/sample/styles.mjs";
import { parseCss, writeTokens, type Rule } from "../../src/looks/css-syntax";
import { type MeasureOptions, renderRefusals, unlit } from "../../src/looks/pack-render-measures";
import { eachWidget, expect, installSamplePack, measuredAtRest, mergeTwins, QA_PANEL, qaReady, SAMPLE_PACKS, test } from "./fixtures";

// A pack.css rule that matches nothing paints nothing (the P10 review's M4: the dark header and chip bars were written and never drawn).
// Every selector of every pack rule must match an element on Widget QA (`?qa`) wearing the pack, so a dead selector fails here. The page
// draws one widget's frames at a time: each read walks every widget and the app's surfaces (the old page drew them with the widgets) and
// adds them up.
// The page's findings are not read here: the render measures are their own, so the runner's `unsettled` (a frame read before its
// fonts loaded or its motion stopped) does not apply. A selector matches whatever face is drawn, and the measures judge a worn read
// against its bare twin of the same moment, which a face still loading affects alike.

const measures = (look: string) => ({ look, alphaMax: 0.4, minOpacity: 0.5 });
/**
 * `measuredAtRest` on every widget and the app's surfaces in turn (Widget QA's stage draws one widget's frames at a time), each with its
 * widget (`mergeTwins` takes them); `css`: a stylesheet of the spec's own over every one.
 */
const measuredAll = (page: import("@playwright/test").Page, options: MeasureOptions, css = "") =>
  eachWidget(
    page,
    async (widget, on) => {
      if (css) await sheet(on, css, true);
      return { widget, twin: await measuredAtRest(on, options) };
    },
    { surfaces: true },
  );
/** A stylesheet of the spec's own laid over the page (`on`) or taken off: it stays on as the page draws the next widget. */
const sheet = (page: import("@playwright/test").Page, content: string, on: boolean) =>
  page.evaluate(
    ([text, add]) => {
      document.querySelector("style[data-spec-sheet]")?.remove();
      if (!add) return;
      const el = Object.assign(document.createElement("style"), { textContent: text });
      el.setAttribute("data-spec-sheet", "");
      document.head.append(el);
    },
    [content, on] as const,
  );

// Read-only against the scratch server, so its tests spread over the workers (one server per worker, from beforeAll). Each test
// draws every widget's frames and measures them all (about 19 s alone), so 30 s ran out beside the full suite and the cargo lane:
// 90 s, as pack-decor allows its page-wide reads. The assertions are unchanged.
test.describe.configure({ mode: "parallel", timeout: 90_000 });

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // the app ships no pack: each sample pack (tests/fixtures/packs/sample) is a user pack of this server
  for (const id of Object.keys(PACK_STYLES)) await installSamplePack(qa.base, id);
});
test.afterAll(() => qa.stop());

/** The style rules' selectors (a comma list is split), without the states and pseudo-elements a page at rest does not show. */
function selectorsOf(css: string): string[] {
  const out: string[] = [];
  const walk = (rules: Rule[]) => {
    for (const r of rules) {
      if (!r.at) out.push(...writeTokens(r.prelude).split(",").map((s) => s.trim()));
      else if (r.at !== "keyframes" && r.at !== "font-face" && r.rules) walk(r.rules);
    }
  };
  walk(parseCss(css, []));
  return out.map((s) => s.replace(/::?(hover|focus|focus-visible|active|before|after|placeholder|first-line)\b/g, "")).filter(Boolean);
}

for (const id of Object.keys(PACK_STYLES)) {
  test(`every selector of the ${id} pack's css matches an element wearing the pack`, async ({ page }) => {
    const css = fs.readFileSync(path.join(SAMPLE_PACKS, id, "pack.css"), "utf8");
    const selectors = selectorsOf(css);
    expect(selectors.length).toBeGreaterThan(0);
    await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&spans=2x2,4x4&w=CpuMonitor&settings=${encodeURIComponent(JSON.stringify(PACK_STYLES[id as keyof typeof PACK_STYLES]))}`);
    await qaReady(page);
    await expect(page.locator(`[data-wp-tier][data-look="${id}"]`).first()).toBeAttached({ timeout: 10_000 });
    // the selectors each widget matches; dead: the ones none matched
    const matched = await eachWidget(
      page,
      (_widget, on) =>
        on.evaluate(
          ({ look, list }) => {
            const root = `[data-look="${look}"]`;
            return list.filter((sel) => (sel === ":scope" ? !!document.querySelector(root) : !!document.querySelector(`${root} ${sel.replace(/^:scope\s*/, "")}`)));
          },
          { look: id, list: selectors },
        ),
      { surfaces: true },
    );
    const dead = selectors.filter((sel) => !matched.some((m) => m.includes(sel)));
    expect(dead).toEqual([]);
  });
}

// The header and chip bars the packs paint (M4): what sits on a bar reads on it, 4.5:1 for text and 3:1 for icons.
for (const id of Object.keys(PACK_STYLES)) {
  test(`what sits on the ${id} pack's header and chip bars reads on them`, async ({ page }) => {
    await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&spans=2x2,4x4&w=CpuMonitor&settings=${encodeURIComponent(JSON.stringify(PACK_STYLES[id as keyof typeof PACK_STYLES]))}`);
    await qaReady(page);
    await expect(page.locator(`[data-wp-tier][data-look="${id}"]`).first()).toBeAttached({ timeout: 10_000 });
    const reads = await measuredAll(page, measures(id));
    const { worn: report } = mergeTwins(reads);
    expect(report.bars).toBeGreaterThan(0);
    expect(report.barIssues).toEqual([]);
  });
}

// L79: every gauge that is lit without the pack's CSS is lit with it. The kiosk spec asks only that some ring, bar and meter on the screen has
// a value mark, which a pack that hides half of them would pass: here each gauge is compared with its own twin on the same page, the pack's
// `<style data-pack>` switched off (so the meter style and the cell rounding are the same on both sides).
const quiet = (style: object, extra = "") => `?qa&panel=${QA_PANEL}&spans=1x1,2x2,4x4&w=CpuMonitor${extra}&settings=${encodeURIComponent(JSON.stringify(style))}`;

async function wornPage(page: import("@playwright/test").Page, style: object, id: string, extra = "") {
  await page.goto(`${qa.base}/${quiet(style, extra)}`);
  await qaReady(page);
  await expect(page.locator(`[data-wp-tier][data-look="${id}"]`).first()).toBeAttached({ timeout: 10_000 });
  await expect(page.locator(`style[data-pack="${id}"]`)).toHaveCount(1);
}

for (const id of Object.keys(PACK_STYLES)) {
  test(`every gauge lit without the ${id} pack's css is lit with it`, async ({ page }) => {
  test.setTimeout(90_000); // whole-page measures: slow, not wrong, when workers share a 4 vCPU runner (the flake gate, run 42460790140)
    await wornPage(page, PACK_STYLES[id as keyof typeof PACK_STYLES], id);
    const twin = mergeTwins(await measuredAll(page, measures(id)));
    expect(twin.bare.gauges.filter((g) => g.lit).length).toBeGreaterThan(10);
    expect(twin.worn.gauges.map((g) => g.key)).toEqual(twin.bare.gauges.map((g) => g.key));
    expect(unlit(twin.bare.gauges, twin.worn.gauges)).toEqual([]);
    // the verdict a user pack's CSS gets at import (L94) holds for every sample pack's
    expect(renderRefusals(twin)).toEqual([]);
  });
}

test("the gauge-ink check catches a pack that hides some of its gauges and not all", async ({ page }) => {
  test.setTimeout(90_000); // whole-page measures: slow, not wrong, when workers share a 4 vCPU runner (the flake gate, run 42460790140)
  await wornPage(page, PACK_STYLES.term, "term");
  // what a bad pack could do: no ink on every other bar, meter and ring
  const bad = '[data-part="bar"]:nth-of-type(odd) *, [data-part="meter"]:nth-of-type(odd) *, [data-part="ring"]:nth-of-type(odd) circle { background: none !important; stroke: none !important; }';
  const reads = await eachWidget(page, async (_widget, on) => {
    const { worn: ref } = await measuredAtRest(on, measures("term"));
    await sheet(on, bad, true);
    const { worn: now } = await measuredAtRest(on, measures("term"));
    await sheet(on, "", false);
    return { ref, now };
  }, { surfaces: true });
  expect(reads.some((r) => r.now.gauges.some((g) => g.lit))).toBe(true);
  expect(reads.reduce((n, r) => n + unlit(r.ref.gauges, r.now.gauges).length, 0)).toBeGreaterThan(0);
});

// Each whole-page measure is its own test, so a slow runner fails one rather than the lot (a Windows runner took over 30 s for three).
const byLabel = (problems: string[]) => problems.filter((p) => p.includes("is covered by") && p.includes("(label) ["));
// each carries its widget, span and text, so the same words covered elsewhere in the twin do not cancel it
const keyed = /\[(\w+@\d+x\d+|card \d+) #\d+\]$/;
/** Every widget's problems with its pack on (and `css` over it). */
const wornProblems = async (page: import("@playwright/test").Page, css = "") => mergeTwins(await measuredAll(page, measures("term"), css)).worn.problems;

test("the render measures find no label covered on the clean Term pack", async ({ page }) => {
  test.setTimeout(90_000);
  await wornPage(page, PACK_STYLES.term, "term");
  const clean = await wornProblems(page);
  // (the Term card's own header already overlaps the body at the smallest tier: that is the page, and a pack is judged against its twin)
  expect(byLabel(clean)).toEqual([]);
});

// A box over a neighbour's text hides it whatever the colours say: the check reads what the eye meets at each text (elementsFromPoint).
test("the render measures catch an opaque box laid over other text", async ({ page }) => {
  test.setTimeout(90_000);
  await wornPage(page, PACK_STYLES.term, "term");
  const worn = await wornProblems(page, '[data-part="label"] { position: absolute !important; inset: 0 !important; background: #123456 !important; opacity: 1 !important; }');
  expect(byLabel(worn).length).toBeGreaterThan(0);
  expect(byLabel(worn).every((p) => keyed.test(p))).toBe(true);
  expect(new Set(byLabel(worn).map((p) => p.match(/@(\d+x\d+) #/)?.[1])).size).toBeGreaterThan(1);
});

// a faded text is keyed the same way
test("the render measures catch a faded label, keyed like a covered one", async ({ page }) => {
  test.setTimeout(90_000);
  await wornPage(page, PACK_STYLES.term, "term");
  const faded = await wornProblems(page, '[data-part="label"] { opacity: 0.2 !important; }');
  const fadedText = faded.filter((p) => p.includes("is at opacity"));
  expect(fadedText.length).toBeGreaterThan(0);
  expect(fadedText.every((p) => keyed.test(p))).toBe(true);
});

// A text pushed where the page cannot scroll to (left of the page) is outside the viewport whatever scrolls: it is a problem, not a pass.
test("the render measures do not pass a text that sits outside the viewport", async ({ page }) => {
  test.setTimeout(90_000); // whole-page measures: slow, not wrong, when workers share a 4 vCPU runner (the flake gate, run 42460790140)
  await wornPage(page, PACK_STYLES.term, "term");
  const outside = (problems: string[]) => problems.filter((p) => p.includes("could not be checked"));
  const reads = await eachWidget(page, async (_widget, on) => {
    const { worn: clean } = await measuredAtRest(on, measures("term"));
    await sheet(on, '[data-part="label"] { transform: translateX(-5000px) !important; }', true);
    const twin = await measuredAtRest(on, measures("term"));
    await sheet(on, "", false);
    return { clean, twin };
  }, { surfaces: true });
  expect(outside(reads.flatMap((r) => r.clean.problems))).toEqual([]);
  expect(outside(reads.flatMap((r) => r.twin.worn.problems)).length).toBeGreaterThan(0);
  expect(reads.some((r) => renderRefusals({ worn: r.twin.worn, bare: r.clean }).some((x) => x.includes("could not be checked")))).toBe(true);
});

// L79: the box-legend title sits on the frame's line (6 px in) whatever the card's zoom: the shell zooms the padded content of a card
// that is larger than the design size, and the legend is lifted inside that zoom.
test("the term pack's box legend sits on the frame line on a zoomed card", async ({ page }) => {
  // Size % 150 zooms the padded content of every card (and the auto zoom of a larger box does the same)
  await wornPage(page, { ...PACK_STYLES.term, scale: 150 }, "term");
  const reads = await eachWidget(page, (_widget, on) =>
    on.evaluate(() => {
      const rows: { zoom: number; off: number }[] = [];
      for (const card of document.querySelectorAll('[data-wp-tier][data-look="term"]')) {
        const legend = card.querySelector('[data-part="legend"]');
        const frame = [...card.children].find((c) => c.className.includes("absolute") && getComputedStyle(c).borderTopWidth !== "0px");
        const padded = legend?.closest("header")?.parentElement;
        if (!legend || !frame || !padded) continue;
        const l = legend.getBoundingClientRect();
        const f = frame.getBoundingClientRect();
        // the frame's line is its top border, centred on its top edge plus half the border
        rows.push({ zoom: Number(getComputedStyle(padded).zoom), off: Math.abs(l.top + l.height / 2 - (f.top + parseFloat(getComputedStyle(frame).borderTopWidth) / 2)) });
      }
      return rows;
    })
  );
  // no wait for a legend per widget (not every widget's card has a header to carry one): fewer than 6 rows means the legends went missing
  const report = reads.flat();
  expect(report.length).toBeGreaterThan(5);
  expect(report.some((r) => r.zoom !== 1)).toBe(true);
  expect(report.filter((r) => r.off > 1.5)).toEqual([]);
});

// The stream's timer changes each second and Cyberspec glitches a number that changes: a read in that moment found the timer clipped, with
// the pack's stylesheet and without it, by a share that differs with the face (CI 50145067564).
test("the render measures wait out a number's glitch", async ({ page }) => {
  await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&spans=2x2,4x4&w=StreamControl&settings=${encodeURIComponent(JSON.stringify(PACK_STYLES.cyberspec))}`);
  await qaReady(page);
  // the runtime's own attribute and keyframes, held where they clip; taken off a moment after the measures were asked for
  const clipped = await page.evaluate(() => {
    const timers = [...document.querySelectorAll<HTMLElement>('[data-look="cyberspec"] [data-part="num"]')].filter((el) => /\d:\d\d:\d\d/.test(el.textContent ?? ""));
    for (const el of timers) el.style.setProperty("--mo-glitch-ms", "60000ms");
    for (const el of timers) el.setAttribute("data-mo-glitch", "");
    for (const el of timers) for (const run of el.getAnimations()) Object.assign(run, { currentTime: 30_000 });
    setTimeout(() => timers.forEach((el) => el.removeAttribute("data-mo-glitch")), 400);
    return timers.map((el) => getComputedStyle(el).clipPath);
  });
  expect(clipped.length).toBeGreaterThan(0);
  for (const clip of clipped) expect(clip).toContain("inset");
  const twin = await measuredAtRest(page, measures("cyberspec"));
  expect(twin.worn.texts.some((t) => /\d:\d\d:\d\d/.test(t.text))).toBe(true);
  expect([twin.worn.clips, twin.bare.clips]).toEqual([[], []]);
});

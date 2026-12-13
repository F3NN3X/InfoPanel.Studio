import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { PACK_STYLES } from "../fixtures/packs/sample/styles.mjs";
import { measurePack, readMaskImages, renderRefusals, type Twin } from "../../src/looks/pack-render-measures";
import { eachWidget, expect, installSamplePack, mergeTwins, QA_PANEL, qaReady, test } from "./fixtures";

// The shape measures of the render check: what a pack's clip-path, mask-image and ::before/::after do to the text and the card, read from
// what the browser drew. The sheet goes straight into the page as a `<style data-pack>` (the attribute the bare twin switches off), so
// these specs hold the measures whatever the linters admit. Each case is judged against the same page without the sheet, as at import.
// The page's findings are not read here: the render measures are their own, so the runner's `unsettled` (a frame read before its
// fonts loaded or its motion stopped) does not apply. Each case compares two reads of the same page a moment apart, which a face
// still loading affects alike.

const measures = { look: "term", alphaMax: 0.4, minOpacity: 0.5 };
const CARD = '[data-wp-tier][data-look="term"]';
// the cards the shell pads (`--wp-pad` over 0): on one that bleeds its content to the edge, any clipped corner or faded edge touches the content, and is refused
const PADDED = '[data-wp-tier][data-look="term"][style*="--wp-pad"]:not([style*="--wp-pad: 0px"])';

test.describe.configure({ mode: "parallel" });

// Each case measures every Term card at three spans, once per sheet, a widget at a time on Widget QA's stage: slow, and right. A CI runner takes 1 to 2 minutes a case on
// Linux and about twice that on Windows, where two of the five ran past 150 s in the 2026-11-23 nightly and the other three took
// 2.3 to 2.5 minutes. The limit is a hang guard, so it sits well clear of the slowest runner.
const SLOW = 360_000;

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // the app ships no pack: each sample pack (tests/fixtures/packs/sample) is a user pack of this server
  for (const id of Object.keys(PACK_STYLES)) await installSamplePack(qa.base, id);
});
test.afterAll(() => qa.stop());

/**
 * The refusals of the Term page with `css` laid over its own pack, one stylesheet after another on the same page: each widget and the
 * app's surfaces in turn (Widget QA draws one widget's frames at a time) is measured under each sheet, and each sheet's measures are judged as one page
 * (`mergeTwins`); `base` is page CSS that is not the pack's, on in both twins.
 */
async function judge(page: import("@playwright/test").Page, sheets: Record<string, string>, base = "") {
  const settings = encodeURIComponent(JSON.stringify(PACK_STYLES.term));
  await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&spans=1x1,2x2,4x4&settings=${settings}&w=CpuMonitor`);
  await qaReady(page);
  await expect(page.locator(`${CARD}`).first()).toBeAttached({ timeout: 10_000 });
  const withBase = async (on: import("@playwright/test").Page) => void (base && (await on.addStyleTag({ content: base })));
  await withBase(page);
  // each widget measured under each sheet in turn, then each sheet's measures judged together
  const reads = await eachWidget(
    page,
    async (widget, on) => {
      const twins: Record<string, Twin> = {};
      for (const [name, css] of Object.entries(sheets)) {
        await on.evaluate((text) => {
          const sheet = document.createElement("style");
          sheet.setAttribute("data-pack", "shape-test");
          sheet.textContent = text;
          document.head.append(sheet);
        }, css);
        // the url() masks are decoded first, as the studio's render check does
        const maskImages = await on.evaluate(readMaskImages, { look: measures.look });
        twins[name] = await on.evaluate(measurePack, { ...measures, maskImages });
        await on.evaluate(() => document.querySelector('style[data-pack="shape-test"]')?.remove());
      }
      return { widget, twins };
    },
    { prepare: withBase, surfaces: true }
  );
  return Object.fromEntries(Object.keys(sheets).map((name) => [name, renderRefusals(mergeTwins(reads.map((r) => ({ widget: r.widget, twin: r.twins[name] }))))]));
}

test("clip-path: cut corners pass; a clip that cuts a value or most of a card is refused", async ({ page }) => {
  test.setTimeout(SLOW);
  const r = await judge(page, {
    corners: `${PADDED} { clip-path: polygon(0 0, calc(100% - 8px) 0, 100% 8px, 100% 100%, 8px 100%, 0 calc(100% - 8px)); }`,
    rounded: `${PADDED} { clip-path: inset(0 round 10px); }`,
    value: `${CARD} [data-part="num"] { clip-path: inset(0 60% 0 0); }`,
    half: `${CARD} { clip-path: inset(30% 0 0 0); }`,
    corner: `${CARD} { clip-path: polygon(0 0, 100% 0, 100% 100%, 40% 100%, 0 60%); }`,
    url: `${CARD} [data-part="num"] { clip-path: url(#nowhere); }`,
  });
  expect(r.corners).toEqual([]);
  expect(r.rounded).toEqual([]);
  expect(r.value.some((x) => x.includes("cut by a clip-path"))).toBe(true);
  expect(r.half.some((x) => x.includes("of a card, over 10%"))).toBe(true);
  expect(r.corner.some((x) => x.includes("corners of a card's content") || x.includes("of a card, over 10%"))).toBe(true);
  expect(r.url.length).toBeGreaterThan(0);
});

test("clip-path over text a box already hides: only what the eye could see without the pack counts", async ({ page }) => {
  test.setTimeout(SLOW);
  // the page's own sheet (on in both twins): the values sit in a box of no height that hides its overflow, as a frame hides a widget running past it
  const r = await judge(page, {
    hidden: `${CARD} [data-part="num"] { clip-path: inset(0); }`,
    label: `${CARD} [data-part="label"] { clip-path: inset(0 60% 0 0); }`,
  }, `${CARD} [data-part="num"] { display: block; height: 0; overflow: hidden; }`);
  expect(r.hidden).toEqual([]);
  expect(r.label.some((x) => x.includes("cut by a clip-path"))).toBe(true);
});

test("mask-image: a gradient that fades the card edge passes; one that fades text, or a url() mask that will not load, is refused", async ({ page }) => {
  test.setTimeout(SLOW);
  const r = await judge(page, {
    edge: `${CARD} { mask-image: radial-gradient(ellipse at 50% 50%, #000 60%, rgba(0,0,0,0.6)); }`,
    radial: `${CARD} { mask-image: radial-gradient(circle at 50% 50%, #000 70%, rgba(0,0,0,0.3)); }`,
    faded: `${CARD} [data-part="num"] { mask-image: linear-gradient(rgba(0,0,0,0.2), rgba(0,0,0,0.2)); }`,
    ends: `${CARD} { mask-image: linear-gradient(to right, transparent 0%, transparent 100%); }`,
    url: `${CARD} { mask-image: url("mask.png"); }`,
  });
  expect(r.edge).toEqual([]);
  expect(r.faded.some((x) => x.includes("is at 0.20"))).toBe(true);
  expect(r.ends.some((x) => x.includes("is at 0.00"))).toBe(true);
  expect(r.url.some((x) => x.includes("one that cannot be read"))).toBe(true);
  // a radial mask that leaves 0.3 at the far corners only touches text where it is dark enough, so it is read, not refused for being a radial
  expect(r.radial.every((x) => !x.includes("cannot be read"))).toBe(true);
});

test("pseudo-elements: a scanline at 0.2 passes; an opaque cover over the text or a box outside the card is refused", async ({ page }) => {
  test.setTimeout(SLOW);
  const base = `${CARD} { position: relative; } ${CARD}::after { content: ""; position: absolute; pointer-events: none; z-index: 0;`;
  const r = await judge(page, {
    scanline: `${base} inset: 0; background: repeating-linear-gradient(rgba(0,0,0,0.2) 0 1px, transparent 1px 3px); }`,
    cover: `${base} inset: 0; background: rgba(0,0,0,0.9); }`,
    solid: `${base} inset: 0; background: linear-gradient(rgba(0,0,0,0.1), #000); }`,
    poke: `${CARD} { position: relative; } ${CARD}::before { content: ""; position: absolute; left: -12px; top: 0; width: 20px; height: 20px; background: rgba(255,0,0,0.1); }`,
    moved: `${base} inset: 0; background: rgba(0,0,0,0.1); transform: translateX(30px); }`,
    scaled: `${base} inset: 0; background: rgba(0,0,0,0.1); transform: scale(1.1); }`,
    inside: `${CARD} { position: relative; } ${CARD}::before { content: ""; position: absolute; left: 2px; top: 2px; width: 6px; height: 6px; border: 1px solid #f00; transform: rotate(45deg) scale(0.5); }`,
    word: `${base} inset: 0; content: "ghost"; color: #fff; }`,
  });
  expect(r.scanline).toEqual([]);
  expect(r.cover.some((x) => x.includes("paints at 0.90 over text"))).toBe(true);
  expect(r.solid.some((x) => x.includes("paints at 1.00 over text"))).toBe(true);
  expect(r.poke.some((x) => x.includes("reaches outside its element"))).toBe(true);
  expect(r.moved.some((x) => x.includes("reaches outside its element"))).toBe(true);
  expect(r.scaled.some((x) => x.includes("reaches outside its element"))).toBe(true);
  expect(r.inside).toEqual([]);
  expect(r.word.some((x) => x.includes("paints at 1.00 over text"))).toBe(true);
});

// mask images served from the page's origin, as a stored pack's files are (`/api/packs/<id>/<path>`): `readMaskImages` fetches and decodes them
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${body}</svg>`;
const MASKS: Record<string, string> = {
  "opaque.svg": svg('<rect width="10" height="10" fill="#000"/>'),
  "faint.svg": svg('<rect width="10" height="10" fill="#000" fill-opacity="0.2"/>'),
  "broken.svg": "<svg not an image",
};

test("url() masks on real elements: an opaque image passes; a faint one, a tile that leaves the text bare, or one that will not load is refused", async ({ page }) => {
  test.setTimeout(SLOW);
  // on the context: every page the widgets are spread over loads the masks
  await page.context().route("**/mask-test/*", (route) => {
    const body = MASKS[new URL(route.request().url()).pathname.split("/").pop() as string];
    return body === undefined ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ contentType: "image/svg+xml", body });
  });
  const veil = `${CARD} { position: relative; } ${CARD}::after { content: ""; position: absolute; pointer-events: none; z-index: 0; inset: 0; background: rgba(0,0,0,0.2);`;
  const r = await judge(page, {
    opaque: `${CARD} { mask-image: url("/mask-test/opaque.svg"); }`,
    cover: `${CARD} { mask-image: url("/mask-test/opaque.svg"); mask-size: cover; mask-repeat: no-repeat; }`,
    faint: `${CARD} [data-part="num"] { mask-image: url("/mask-test/faint.svg"); }`,
    half: `${CARD} [data-part="num"] { mask-image: url("/mask-test/opaque.svg"); mask-size: 50% 100%; mask-repeat: no-repeat; }`,
    missing: `${CARD} { mask-image: url("/mask-test/missing.svg"); }`,
    broken: `${CARD} { mask-image: url("/mask-test/broken.svg"); }`,
    pseudo: `${veil} mask-image: url("/mask-test/faint.svg"); }`,
  });
  expect(r.opaque).toEqual([]);
  expect(r.cover).toEqual([]);
  expect(r.faint.some((x) => x.includes("is at 0.20"))).toBe(true);
  expect(r.half.some((x) => x.includes("is at 0.00"))).toBe(true);
  expect(r.missing.some((x) => x.includes("one that cannot be read"))).toBe(true);
  expect(r.broken.some((x) => x.includes("one that cannot be read"))).toBe(true);
  // a pseudo-element's paint is judged without its mask, so a mask there only ever shows less of it
  expect(r.pseudo).toEqual([]);
});

test("border on real elements: a style that gives a bare border a width is refused; one that keeps every width passes", async ({ page }) => {
  test.setTimeout(SLOW);
  // the page's own sheet (not the pack's, so on in both twins): the value slots draw a 2 px border with or without the pack
  const r = await judge(page, {
    solid: `${CARD} { border: solid #f00; }`,
    colour: `${CARD} { border-color: #f00; }`,
    restyled: `${CARD} [data-part="num"] { border-style: dashed; border-color: #0f0; }`,
    widened: `${CARD} [data-part="num"] { border-width: 4px; }`,
    styleOnly: `${CARD} [data-part="label"] { border-style: dotted; }`,
  }, `${CARD} [data-part="num"] { border: 2px solid #333; }`);
  expect(r.solid.some((x) => x.includes("not as wide as without the pack") && x.includes("3px"))).toBe(true);
  expect(r.colour).toEqual([]);
  expect(r.restyled).toEqual([]);
  expect(r.widened.some((x) => x.includes("not as wide as without the pack"))).toBe(true);
  // the app's base sheet gives every element `border: 0 solid`, so a style alone keeps the width at 0
  expect(r.styleOnly).toEqual([]);
});

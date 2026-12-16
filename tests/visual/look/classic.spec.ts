import { startScratch, type Scratch } from "../../../tools/perf/scratch.mjs";
import { expect, type Page, test } from "@playwright/test";
import { WIDGET_MERGES } from "../../../src/lib/settings-migrate.v19";
import { cellPanel, eachWidget, qaReady } from "../../e2e/fixtures";

// The Classic look (today's default skin) on Widget QA (`?qa`, a widget at a time on its stage): every widget kind at 1x1, 2x2, 4x2 and
// 4x4, once per material, as one image per kind and material (its four frames side by side) in tests/visual/look/baselines/. Windows
// only and outside CI (_docs/TESTING.md, "The look baselines"): the pixels are those of this machine's text rendering.
// Refresh with `npx playwright test --project=look-visual --update-snapshots` after `npm run build`, and say why.
const MATERIALS = ["glass", "matte-light"] as const;
const SPANS = "1x1,2x2,4x2,4x4";
// A small cell keeps the committed images under about 5 MB; the frames are still the exact spans (square cells of 64 px, gap 6).
const PANEL = cellPanel(64, 6);
// What every picture from another server is drawn as: the fixtures name Steam and SteamGridDB images, and a download that is late,
// changed or gone would fail the comparison. Plain shapes with a corner mark, so a wrong crop, size or turn still shows.
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><rect width="600" height="600" fill="#2f5d8a"/><circle cx="300" cy="300" r="180" fill="#e0b24c"/><path d="M0 0h150L0 150z" fill="#d9534f"/></svg>`;

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
});
test.afterAll(() => qa.stop());

for (const material of MATERIALS) {
  test(`every widget kind on ${material}`, async ({ page }) => {
    test.setTimeout(180_000);
    // A fixed clock and zone: reset times and clocks on the fixtures are "now plus".
    await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"));
    // The fixtures' images on localhost (Steam's logo, the media plugin's cover) come from InfoPanel plugins' own servers, up only
    // while those plugins run: refused, the widgets draw their fallback on every machine. The scratch server is 127.0.0.1, not refused.
    await page.context().route(/^http:\/\/localhost:\d+\//, (route) => route.abort("connectionrefused"));
    await page.context().route(
      (url) => url.origin !== new URL(qa.base).origin && url.hostname !== "localhost",
      (route) => (route.request().resourceType() === "image" ? route.fulfill({ contentType: "image/svg+xml", body: PICTURE }) : route.fallback())
    );
    await page.setViewportSize({ width: 1800, height: 1000 });
    // below=1: the sizes under a widget's minimum stay in its row as placeholders, as the baselines have them.
    await page.goto(`${qa.base}/?qa&spans=${SPANS}&panel=${PANEL}&surface=${material}&below=1`);
    // The captions, a frame's outline and its findings pin would be in the shots; the frames are what is compared, 24 px apart as the
    // baselines have them (the page's own spacing is not the widgets').
    const hideCaptions = async (on: Page) =>
      void (await on.addStyleTag({
        content: "figcaption, [data-qa2-canvas] figure > div:has(> figcaption), [data-qa-below] > span, [data-qa2-canvas] figure > div > [aria-hidden] { display: none !important; } [data-qa2-canvas] div:has(> figure[data-qa2-frame]) { gap: 24px !important; } [data-qa2-canvas] { background-image: none !important; }",
      }));
    // The row of span frames (and placeholders) as drawn: the box around them, as tight as the old page's row.
    const rowShot = async (on: Page, id: string) => {
      const clip = await on.evaluate(() => {
        const boxes = [...document.querySelectorAll("[data-qa2-canvas] figure[data-qa2-frame], [data-qa2-canvas] [data-qa-below]")].map((el) => el.getBoundingClientRect());
        const [x, y] = [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top))];
        return { x, y, width: Math.max(...boxes.map((b) => b.right)) - x, height: Math.max(...boxes.map((b) => b.bottom)) - y };
      });
      await expect.soft(on, id).toHaveScreenshot(`${material}/${id}.png`, { clip });
    };
    await hideCaptions(page);
    // An unsettled page would be compared half-built (ledger L50): each widget's frames settle before its shot.
    const ids = await eachWidget(
      page,
      async (id, on) => {
        await rowShot(on, id);
        return id;
      },
      { prepare: hideCaptions }
    );
    expect(ids.length).toBeGreaterThan(60);
    // A widget that merged into another (config v19) draws as its placement migrates: the survivor in its view, under the old id, at
    // the spans its view takes (tools/qa/overflow.mjs keeps their frames the same way).
    for (const m of WIDGET_MERGES) {
      const folder = m.to.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      const { meta } = await import(`../../../src/widgets/${folder}/meta.ts`);
      const [minCols, minRows] = meta.views?.find((v: { id: string }) => v.id === m.view)?.minSize ?? meta.minSize ?? [1, 1];
      const spans = SPANS.split(",").filter((s) => Number(s.split("x")[0]) >= minCols && Number(s.split("x")[1]) >= minRows);
      await page.goto(`${qa.base}/?qa&w=${m.to}&module=${m.to}&spans=${spans.join(",")}&panel=${PANEL}&settings=${encodeURIComponent(JSON.stringify({ ...m.settings({}), surface: material }))}`);
      await hideCaptions(page);
      await qaReady(page);
      await rowShot(page, m.from);
    }
  });
}

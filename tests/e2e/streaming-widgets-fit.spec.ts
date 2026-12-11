import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { cellPanel, eachWidget, expect, settledFindings, test } from "./fixtures";

// The streaming widgets stay inside their zone at the spans a screen gives them, with the demo OBS, chat and mixer
// data of `?qa&data=fixtures` (src/qa/data/demo-streams.ts), at two cell sizes (square, gap 8) and two skins (a card's own Look,
// `settings={"lookId":…}`): nothing pokes out of the zone, overlaps or is cut off by overflow (the probe's three kinds, the overflow
// findings of `window.__qa2`). Each widget is put on the stage in turn.
// A span below a widget's minimum is no frame (StreamChat's 2x1 and 3x1), hence 16 frames of 18. The Elgato Stream Deck widget (minimum 1x1) is held to all 6 of its spans.

// The QA page is served in debug mode only, so these run on their own scratch server with DASHBOARD_DEBUG=1.
// Read-only against the scratch server, so its tests spread over the workers (one server per worker, from beforeAll).
test.describe.configure({ mode: "parallel" });

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
});
test.afterAll(() => qa.stop());

const BIG = { modules: "StreamControl,StreamChat,StreamMixer", spans: "2x1,3x1,2x2,3x2,4x2,4x4", frames: 16 };
const DECK = { modules: "StreamDeck", spans: "1x1,2x1,2x2,3x2,4x2,4x4", frames: 6 };
const SMALL = { modules: "ObsButton,AudioButton,AudioFader", spans: "1x1,1x2,2x1", frames: 9 };

for (const [name, { modules, spans, frames }] of Object.entries({ big: BIG, small: SMALL, deck: DECK })) {
  for (const cell of [110, 150]) {
    for (const skin of ["default", "instrument"]) {
      test(`${name} streaming widgets fit at cell ${cell}, ${skin} skin`, async ({ page }) => {
        // The deck widget draws the demo device only once it is picked.
        const settings = { ...(skin === "default" ? {} : { lookId: skin }), ...(modules === "StreamDeck" ? { device: "demo" } : {}) };
        const pick = Object.keys(settings).length ? `&settings=${encodeURIComponent(JSON.stringify(settings))}` : "";
        await page.goto(`${qa.base}/?qa&data=fixtures&module=${modules}&spans=${spans}&panel=${cellPanel(cell)}${pick}`);
        const read = await eachWidget(page, (widget, on) =>
          settledFindings(on).then(async (all) => ({
            frames: await on.evaluate(() => window.__qa2!.frames().length),
            found: all.filter((f) => (f.kind === "overflow" || f.kind === "unsettled") && f.widget === widget),
          }))
        );
        expect(read.reduce((n, r) => n + r.frames, 0)).toBe(frames);
        // The probe's "overlaps" compares leaf text boxes: in the chat it reads a wrapped line's name and text (inline boxes
        // spanning the lines) and messages scrolled under the header as overlapping, so the chat is held to the other two.
        const found = read.flatMap((r) => r.found).filter((f) => !f.title.startsWith("Text overlaps text") || f.widget !== "StreamChat");
        // a frame read before it settled (`unsettled`), once more after a fresh load, is named too: its probe read a fallback face or a
        // frame mid-motion
        expect(found.map((f) => `${f.frameKey}: ${f.title} [${f.evidence ?? f.detail}]`)).toEqual([]);
      });
    }
  }
}

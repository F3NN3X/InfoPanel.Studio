#!/usr/bin/env node
// The theme-adoption report and the switch round trip, from Widget QA (`?qa&look=<id>`, a scratch server with DASHBOARD_DEBUG=1 on the
// seeded demo data, or `--url` for a page already served: a Vite dev server, the app's debug server). It wears each Look as a screen
// does, puts each widget (and the app's surfaces) on the stage in turn and reads `window.__qa2.adoption()` once its frames are checked:
// per frame the colours that are not the Look's, the text outside the pack's fonts and pack decoration on the rail's items
// (src/qa/engine/adoption.ts). `--round-trip <look>` then, on each stage, wears that Look and comes back (`window.__qa2.roundTrip`)
// and lists what stayed against the fresh load. Needs `npm run build` and the debug sidegrid-server unless `--url` is given.
//   node tools/qa/adoption.mjs --look theme.f3nn3x.cyberspec/crimson     the report under an installed theme package's variant
//   node tools/qa/adoption.mjs --look tui,hud --spans 2x2,4x2            several Looks, other spans
//   --module a,b   only those widgets (the surfaces are drawn without it)   --data live   the server's own data
//   --round-trip classic   also A -> classic -> A; a `look/variant` names a variant on either side
//   --save <dir>   write each report (and trip) to <dir>/<look>.txt
//   --strict   exit 1 when any frame is flagged or was not drawn and so not read
// The frames are drawn on 110 px cells with a gap of 8 (`QA_PANEL`). `--no-script` went with the old page: ?qa has no lever for a pack's
// effect script.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { listedWidgets, openQaPage, QA_PANEL, qaReady, qaUrl, showWidget, startQa } from "./qa-page.mjs";

const VALUED = new Set(["--look", "--spans", "--module", "--data", "--round-trip", "--save", "--url"]);
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--strict") args.strict = true;
  else if (VALUED.has(argv[i]) && argv[i + 1]) args[argv[i].slice(2)] = argv[++i];
  else {
    console.error(`adoption: unknown or incomplete argument: ${argv[i]}\nusage: node tools/qa/adoption.mjs --look id[/variant][,id] [--spans 2x2,4x2] [--module a,b] [--data live] [--round-trip id[/variant]] [--save dir] [--url base] [--strict]`);
    process.exit(2);
  }
}
if (!args.look) {
  console.error("adoption: --look is required (a Look id, a pack id, optionally /variant)");
  process.exit(2);
}
const split = (s) => {
  const [look, variant = ""] = s.split("/");
  return { look, variant };
};
const looks = args.look.split(",").filter(Boolean).map(split);
const spans = args.spans ?? "2x2,4x2";

/** The report as text (`adoptionText`, src/qa/engine/adoption.ts): the flagged frames, most flags first. */
function adoptionText(report) {
  const flagged = report.filter((r) => r.flags.length > 0).sort((a, b) => b.flags.length - a.flags.length);
  const lines = flagged.flatMap((r) => [`${r.frame}: ${r.flags.length}`, ...r.flags.map((f) => `  ${f.kind} ${f.prop} ${f.value} at ${f.at}`)]);
  return [`${flagged.length} of ${report.length} frames flagged`, ...lines].join("\n");
}

const scratch = await startQa({ url: args.url });
const base = scratch.base;
const browser = await chromium.launch({ headless: true });
let flagged = 0;
try {
  for (const { look, variant } of looks) {
    const page = await openQaPage(browser, { base, viewport: { width: 1800, height: 1100 } });
    const query = { panel: QA_PANEL, look, ...(variant ? { variant } : {}), spans, ...(args.module ? { module: args.module } : {}), ...(args.data ? { data: args.data } : {}) };
    await page.goto(qaUrl(base, query), { timeout: 120_000 });
    if (!(await qaReady(page, { timeout: 120_000 }))) console.warn(`adoption: the page did not load under ${look}`);
    const report = [];
    const skipped = [];
    const via = args["round-trip"] ? split(args["round-trip"]) : undefined;
    const trips = [];
    for (const widget of await listedWidgets(page, { surfaces: !args.module })) {
      if (!(await showWidget(page, widget, { timeout: 60_000 }))) console.warn(`adoption: ${widget} did not settle under ${look}`);
      const read = await page.evaluate(() => window.__qa2.adoption());
      report.push(...read.report);
      skipped.push(...read.skipped);
      // the trip on this stage's frames: the stage draws one widget at a time, so each is taken there and back
      if (via) trips.push(await page.evaluate(([l, v]) => window.__qa2.roundTrip(l, v), [via.look, via.variant]));
    }
    // a page that threw draws nothing and would report nothing flagged
    if (!report.length) throw new Error(`adoption: the page drew no frames under ${look}`);
    flagged += report.filter((r) => r.flags.length).length + skipped.length;
    const text = `${adoptionText(report)}${skipped.length ? `\n${skipped.length} not drawn, not read: ${skipped.join(", ")}` : ""}`;
    let out = `== ${look}${variant ? `/${variant}` : ""}\n${text}\n`;
    if (trips.length) {
      // every stage's trip as one: its frames' colours joined, the page-wide leftovers (custom properties, attributes, sheets) once each
      const once = (k) => [...new Set(trips.flatMap((t) => t.diff[k]))];
      const d = { colours: trips.flatMap((t) => t.diff.colours), vars: once("vars"), attrs: once("attrs"), sheets: once("sheets") };
      const trip = trips[0];
      out += `\n== round trip ${trip.from} -> ${trip.via} -> ${trip.from} (${trips.length} stages): ${d.colours.length} frames with colours that stayed, ${d.vars.length} custom properties, ${d.attrs.length} attributes, ${d.sheets.length} sheets\n`;
      for (const c of d.colours) out += `${c.frame}: ${c.changed}\n${c.sample.map((s) => `  ${s}`).join("\n")}\n`;
      for (const line of [...d.vars, ...d.attrs, ...d.sheets]) out += `  ${line}\n`;
    }
    console.log(out);
    if (args.save) {
      fs.mkdirSync(args.save, { recursive: true });
      fs.writeFileSync(path.join(args.save, `${look}${variant ? `-${variant}` : ""}.txt`), out);
    }
    await page.close();
  }
} finally {
  await browser.close();
  scratch.stop();
}
if (args.strict && flagged) {
  console.error(`adoption: ${flagged} flagged or unread frame(s)`);
  process.exit(1);
}

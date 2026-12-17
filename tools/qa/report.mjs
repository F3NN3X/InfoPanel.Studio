#!/usr/bin/env node
// One report from Widget QA (`?qa`, `window.__qa2`): per frame its key, size, issues (the overflow probe), theme flags and note, plus a
// summary; clean frames are counted, not listed. Each widget asked for is put on the stage in turn and read once its frames are checked
// (`set`, `ready`, `frames`, `findings`), then each of its views alone (`views`, `view:<id>`), on a scratch server (DASHBOARD_DEBUG=1, fixture data, the overflow runner's clock and image
// rule), or `--url` for a page already served. Report first; shoot only what it flags (--shots). Needs `npm run build` and the debug
// sidegrid-server unless `--url` or `--vite` is given. `node tools/qa/report.mjs --help` lists the flags.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { compareFrames, compareMatrix, FRAMES_KEY, frameCounts, MATRIX_PANELS, matrixOf, splitBaseline, totals } from "./matrix.mjs";
import { causesOf } from "./causes.mjs";
import { cellPanel, eachView, flagOf, issueOf, listedWidgets, openQaPage, QA_PANEL, qaReady, qaUrl, showWidget, startQa, viewKey } from "./qa-page.mjs";

/** The settings a flag sets on every Sizes and Free frame (`settings=`), as the old page's look keys did: `--skin` is the card's Look. */
const SETTING_FLAGS = { skin: "lookId", variant: "variant", graph: "graph", meter: "meter", accent: "accent", radius: "radius" };
/** The old page's flags `?qa` has no lever for: refused, with why. */
const GONE = {
  fx: "the effects level is not a lever of ?qa",
  script: "the pack script switch is not a lever of ?qa",
  theme: "page palettes went with the old page",
  q: "the search is not in the URL: use --module",
  ws: "per-widget settings are cut: use --module with --settings",
  wdata: "per-widget data is cut: use --data",
};
const VALUED = new Set(["module", "spans", "look", "data", "settings", "surface", "panel", "cell", "gap", "focus", "free", "screen", "page", "size", "cells", "spacing", "frame", "url", "shots", "shots-all", "fail-on", "out", ...Object.keys(SETTING_FLAGS), ...Object.keys(GONE)]);
const FLAGS = new Set(["md", "all", "notes", "help", "vite", "matrix", "cut", "classic"]);
/** The four looks reads (`src/qa/engine/looks.ts`): warnings the page's list does not show yet; the report reads them on every frame drawn. */
const LOOKS = ["truncated", "tiny", "wasted", "stacked"];
const FAIL_ON = { issues: "withIssues", flags: "withFlags", empty: "withEmpty", notes: "openNotes", unsettled: "unsettled" };
/** What `--notes` takes after it, if anything: the open notes (the default), the fixed ones or all. */
const NOTE_KINDS = new Set(["open", "fixed", "all"]);

const USAGE = `usage: node tools/qa/report.mjs [page flags] [output flags]   (npm run qa:report -- …)
page flags (the URL of ?qa, src/qa/page/api.ts):
  --module a,b          only those widgets (without it: every widget, and the app's surfaces); each widget's views too
  --spans 2x1,4x2       other spans (default: the sizes that suit the panel's cells, from px targets per shape and the widget's default)
  --classic             the old fixed spans 1x1,2x1,3x1,1x2,2x2,4x2 (the page's "Classic sizes")
  --panel 1920x550/12x12[/4,4]   the Panel the frames are drawn on: a span's px is its cells' (default: 110 px cells, gap 8)
  --cell 150 --gap 8    square cells of that many px and that gap (a Panel of 12x8 of them, no padding; --gap alone: 110 px cells)
  --look id[/variant]   wear a Look as a screen does (tui; an installed theme package: theme.f3nn3x.cyberspec/crimson)
  --skin s  --variant studio  --graph g  --meter m  --accent '#hex'  --radius r   a card setting on every frame (--skin: its Look)
  --surface s           --settings '{json}'   over every frame's demo settings, --settings last
  --data fixtures|stress|live
  --focus Id --free 360x228   the Free canvas: that widget in a frame of that many px (read it with --frame free)
  --screen my-default|<template id>  --page 2   the Screen canvas: a layout's page, zones as the kiosk draws them, on --panel, or
                        --size 1024x600 --cells 16x12 --spacing 8,16 (the active screen's Panel where none is given)
  --url http://…        a page already served (a Vite dev server, the app's debug server) instead of a scratch one
  --vite                start a Vite dev server on this checkout instead: no build and no sidegrid-server (no Rust); what needs the
                        server (widget packages, recipes, data live) is not there
  gone with the old page (refused): --fx, --script, --theme (page palettes), --q, --ws, --wdata; and its layouts rows and
                        galleries
  --matrix              sweep every widget (and its views) over four panels (1920x550/12x12/4,4, 1024x600/12x6, 600x1024/6x12 and the
                        default 110 px cells) at the sizes that suit each panel, and count the overflow kinds and the four looks reads per panel,
                        widget and kind; fails (1) when a count is above tests/qa/matrix-baseline.json (npm run qa:matrix, ~20 min).
                        A count below it prints a hint to re-cut. With --cut: write the baseline from this run instead.
                        Takes no page flag but --url, --vite and --out
output flags:
  --frame key           only one frame: 2x1, view:gauge, zone:<id>, free, surface:rail (any size), or "CpuMonitor 2x1"
  --all                 list the clean frames too (default: counted only)
  --md                  print the report as text for the agent instead of JSON
  --notes [open|fixed|all]   add the notes queue: the open notes in notes.json (or the fixed ones, or all), each
                        with its status, frame reference, link and the report line that reads its frame
  --shots <dir>         write a PNG of each listed frame (its box and 12 px around it) to <dir>
  --shots-all <dir>     the same for every frame
  --out <dir>           also write report.json and report.md to <dir>
  --fail-on issues,flags,empty,notes,unsettled   exit 1 when any frame has one of them (empty: an empty state; notes: an open
                        one; unsettled: read before its fonts loaded or its motion stopped)
looks: every frame also gets the four looks reads (truncated, tiny, wasted, stacked) as "looks"; they are not counted as wrong frames
theme flags: under a Look its colours, fonts and pack decoration; with none worn, contrast only
exit: 0, 1 (--fail-on), 2 (bad arguments or the page did not load)`;

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const name = argv[i].startsWith("--") ? argv[i].slice(2) : "";
  if (name === "notes") args.notes = NOTE_KINDS.has(argv[i + 1]) ? argv[++i] : true;
  else if (FLAGS.has(name)) args[name] = true;
  else if (VALUED.has(name) && argv[i + 1] !== undefined) args[name] = argv[++i];
  else {
    console.error(`report: unknown or incomplete argument: ${argv[i]}\n${USAGE}`);
    process.exit(2);
  }
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
for (const k of Object.keys(GONE))
  if (args[k] !== undefined) {
    console.error(`report: --${k} went with the old page: ${GONE[k]}`);
    process.exit(2);
  }
const failOn = (args["fail-on"] ?? "").split(",").filter(Boolean);
for (const k of failOn)
  if (!Object.hasOwn(FAIL_ON, k)) {
    console.error(`report: --fail-on takes issues, flags, empty, notes or unsettled, not ${k}`);
    process.exit(2);
  }
if (args.cut && !args.matrix) {
  console.error("report: --cut goes with --matrix");
  process.exit(2);
}
if (args.matrix) {
  const bad = ["module", "spans", "classic", "panel", "cell", "gap", "look", "variant", "data", "settings", "surface", "focus", "free", "screen", "page", "size", "cells", "spacing", "frame", "shots", "shots-all", ...Object.keys(SETTING_FLAGS)].filter((k) => args[k] !== undefined);
  if (bad.length) {
    console.error(`report: --matrix sweeps the whole set on its own panels: no --${bad.join(", --")}`);
    process.exit(2);
  }
}
const shotDir = args["shots-all"] ?? args.shots;

const [look, variant = ""] = (args.look ?? "").split("/");
const screenPanel = args.size ? `${args.size}${args.cells ? `/${args.cells}${args.spacing ? `/${args.spacing}` : ""}` : ""}` : "";
// --gap alone keeps the default 110 px cells
const panel = args.panel ?? (args.cell || args.gap !== undefined ? cellPanel(Number(args.cell ?? 110), args.gap === undefined ? 8 : Number(args.gap)) : args.screen ? screenPanel : QA_PANEL);
let settings = {};
try {
  settings = { ...Object.fromEntries(Object.entries(SETTING_FLAGS).flatMap(([flag, key]) => (args[flag] === undefined ? [] : [[key, args[flag]]]))), ...(args.settings ? JSON.parse(args.settings) : {}) };
} catch {
  console.error(`report: --settings is not JSON: ${args.settings}`);
  process.exit(2);
}
const canvas = args.screen ? { canvas: "screen", layout: args.screen, ...(args.page ? { page: args.page } : {}) } : args.focus ? { canvas: "free", w: args.focus, ...(args.free ? { free: args.free } : {}) } : {};
const params = {
  ...canvas,
  ...(panel ? { panel } : {}),
  ...(args.module ? { module: args.module } : {}),
  ...(args.spans ? { spans: args.spans } : {}),
  ...(args.classic ? { sizes: "classic" } : {}),
  ...(look ? { look } : {}),
  ...(variant ? { variant } : {}),
  ...(args.data ? { data: args.data } : {}),
  ...(args.surface ? { surface: args.surface } : {}),
  ...(Object.keys(settings).length ? { settings: JSON.stringify(settings) } : {}),
};
const fileSafe = (s) => s.replace(/[^\w.-]+/g, "_");
// The notes as the repo holds them now, not as the build bundled them: a note saved or fixed since the last build is read as it is.
const notesFile = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../src/qa/data/notes.json"), "utf8"));

/** A frame's name as the old reports gave it (`CpuMonitor 2x1`) and its key past the widget (`2x1`, `zone:<id>`, `free:360x228`). */
const nameOf = (key) => key.replace("@", " ");
const partOf = (key) => key.slice(key.indexOf("@") + 1);
const kindOf = (key) => (/^(zone|free|surface|view):/.exec(partOf(key))?.[1] ?? "span");
// a ref matches a frame whole, or the start of its key up to a `:` (`surface:alerts` is `AppSurfaces@surface:alerts:300x200`)
const matches = (key, ref) =>
  ref === key || ref === nameOf(key) || ref === partOf(key) || key.startsWith(`${ref}:`) || partOf(key).startsWith(`${ref}:`) || (ref === "free" && kindOf(key) === "free");

/** One frame as the report lists it, from the page's frame and the findings in it; `link` opens it. */
function frameOf(f, found, link) {
  const mine = found.filter((x) => x.frameKey === f.key);
  const note = mine.find((x) => x.kind === "note");
  const empty = mine.find((x) => x.kind === "empty");
  const unsettled = mine.find((x) => x.kind === "unsettled");
  return {
    frame: nameOf(f.key),
    module: f.widget,
    key: partOf(f.key),
    kind: kindOf(f.key),
    size: [Math.round(f.px.w), Math.round(f.px.h)],
    ...(f.view ? { view: f.view } : {}),
    // an issue the notes accept is listed beside the frame's issues, not in them: it is known and does not make the frame "wrong"
    issues: mine.filter((x) => (x.kind === "overflow" || x.kind === "bleed") && !x.accepted).map(issueOf),
    ...(mine.some((x) => (x.kind === "overflow" || x.kind === "bleed") && x.accepted) ? { accepted: mine.filter((x) => (x.kind === "overflow" || x.kind === "bleed") && x.accepted).map(issueOf) } : {}),
    flags: mine.filter((x) => x.kind === "flag").map(flagOf),
    // beside the frame's issues and flags, not in them: a frame with only these reads is not "wrong" (no --fail-on counts them)
    ...(mine.some((x) => LOOKS.includes(x.kind)) ? { looks: mine.filter((x) => LOOKS.includes(x.kind)).map((x) => ({ kind: x.kind, title: x.title, ...(x.detail ? { detail: x.detail } : {}), ...(x.evidence ? { evidence: x.evidence } : {}) })) } : {}),
    ...(empty ? { empty: empty.detail ?? empty.title } : {}),
    // read before it settled: info beside the frame's findings, not an issue or a flag (no --fail-on counts it)
    ...(unsettled ? { unsettled: unsettled.detail } : {}),
    ...(note ? { note: note.title, noteStatus: note.status ?? "open", ...(note.at ? { noteAt: note.at } : {}) } : {}),
    link,
  };
}

const openNote = (f) => !!f.note && f.noteStatus !== "fixed";
// a frame read before it settled is listed too: clean is not known for it
const wrong = (f) => f.issues.length > 0 || f.flags.length > 0 || !!f.empty || openNote(f) || !!f.unsettled;

/** The notes in notes.json (open, fixed or all; not the accepted findings'), each with its frame reference, link and the report line that reads its frame. */
function notesOf(kind, base) {
  return Object.entries(notesFile).flatMap(([module, byKey]) =>
    Object.entries(byKey).flatMap(([key, n]) => {
      if (key.startsWith("accept:")) return []; // an accepted finding's entry, not a note
      const status = typeof n === "string" ? "open" : (n.status ?? "open");
      if (kind !== "all" && status !== (kind === true ? "open" : kind)) return [];
      const text = typeof n === "string" ? n : n.text;
      const at = typeof n === "string" ? undefined : n.at;
      const ref = key === "*" ? module : `${module} ${key}`;
      // a later note on a span (`2x1~2`) is on the span's frame
      const span = key.replace(/~\d+$/, "");
      const frame = /^\d+x\d+$/.test(span) ? ` --frame ${span} --spans ${span}` : "";
      return [{ module, key, text, status, ...(at ? { at } : {}), ref, link: qaUrl(base, { panel: QA_PANEL, w: module, ...(frame ? { sel: `${module}@${span}` } : {}) }), reproduce: `node tools/qa/report.mjs --module ${module}${frame}` }];
    })
  );
}

let qa;
try {
  qa = await startQa({ url: args.url, vite: args.vite });
} catch (e) {
  console.error(`report: the QA page's server did not start: ${e.message}${args.vite || args.url ? "" : "\n(a scratch server needs `npm run build` and the debug sidegrid-server; --vite starts a Vite dev server instead)"}`);
  process.exit(2);
}
const browser = await chromium.launch({ headless: true });
const frames = [];
/** `--matrix`: each panel's frames. */
const matrixFrames = {};
const shots = new Map();
/** Frames a shot was asked for and not taken: not visible when it came. */
const skippedShots = [];
let unsettled = 0;
/** What did not settle, named, so a failed matrix says where to look. */
const unsettledAt = [];
try {
  // the overflow runner's page: the same clock, zone and image rule, so the issues read as its do
  const page = await openQaPage(browser, { base: qa.base, viewport: { width: 1800, height: 1000 }, clock: "2026-01-15T12:00:00Z", stubImages: true });
  // one sweep of the stage under `at` (the page's params): every widget's frames, then each widget's views, into `into`
  const sweep = async (at, into) => {
    await page.goto(qaUrl(qa.base, at), { timeout: 120_000 });
    if (!(await qaReady(page, { timeout: 120_000 }))) {
      unsettled++;
      unsettledAt.push(`stage ${at.panel ?? ""}`.trim());
    }
    // what one stage shows now, read once its frames are checked; its frames shot while they are drawn. A view's frame (`view`) is keyed
    // `<widget>@view:<id>`, and its link opens the view.
    const read = async (view) => {
      const drawn = await page.evaluate(() => window.__qa2.frames());
      const keyOf = new Map(drawn.map((f) => [f.key, view ? viewKey(f.key, view) : f.key]));
      // the check store's word (`checked`), not the figure's `data-qa2-checked`, which lags it by a render
      const checked = new Set(drawn.filter((f) => f.checked).map((f) => f.key));
      const found = (await page.evaluate(() => window.__qa2.findings({ looks: true }))).map((x) => ({ ...x, frameKey: keyOf.get(x.frameKey) ?? x.frameKey }));
      const linkOf = (f) => (view ? `${page.url().replace(/&sel=[^&]*/, "")}&sel=${f.key}` : qaUrl(qa.base, { ...at, ...(at.canvas ? {} : { w: f.widget }), sel: f.key }));
      const listed = drawn.map((f) => ({ box: f.key, checked: checked.has(f.key), ...frameOf({ ...f, key: keyOf.get(f.key) }, found, linkOf(f)) })).filter((f) => !args.frame || matches(`${f.module}@${f.key}`, args.frame));
      into.push(...listed);
      if (!shotDir) return;
      fs.mkdirSync(shotDir, { recursive: true });
      for (const f of listed.filter((f) => args["shots-all"] || args.all || wrong(f))) {
        const key = f.box;
        const box = page.locator(`[data-qa2-box="${key}"], figure[data-qa-zone][data-qa2-frame="${key}"] > [data-zone-id]`).first();
        await box.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const b = await box.boundingBox();
        if (!b) {
          skippedShots.push(f.frame);
          continue;
        }
        const file = path.join(shotDir, `${fileSafe(f.frame)}.png`);
        // the box and a margin, so what pokes out of it is in the shot
        await page.screenshot({ path: file, animations: "disabled", caret: "hide", clip: { x: Math.max(0, b.x - 12), y: Math.max(0, b.y - 12), width: b.width + 24, height: b.height + 24 } });
        shots.set(f.frame, file);
      }
    };
    if (canvas.canvas) await read();
    else {
      const widgets = await listedWidgets(page, { surfaces: !args.module });
      for (const widget of widgets) {
        if (!(await showWidget(page, widget, { timeout: 60_000 }))) {
          unsettled++;
          unsettledAt.push(`${widget} on ${at.panel ?? "the panel"}`);
        }
        await read();
      }
      // then each widget's views, a page each (the view's settings are read as the page loads)
      for (const widget of widgets)
        await eachView(page, qa.base, at, widget, async (view, settled) => {
          if (!settled) {
            unsettled++;
            unsettledAt.push(`${widget} view:${view} on ${at.panel ?? "the panel"}`);
          }
          await read(view);
        });
    }
  };
  if (args.matrix) for (const panel of MATRIX_PANELS) await sweep({ ...params, panel }, (matrixFrames[panel] = []));
  else await sweep(params, frames);
} catch (e) {
  console.error(`report: ${e.message}`);
  process.exitCode = 2;
} finally {
  await browser.close();
  qa.stop();
}
if (process.exitCode === 2) process.exit(2);
if (args.matrix) {
  const now = matrixOf(matrixFrames);
  const nowFrames = frameCounts(matrixFrames);
  const file = path.resolve(import.meta.dirname, "../../tests/qa/matrix-baseline.json");
  if (args.out) {
    fs.mkdirSync(args.out, { recursive: true });
    fs.writeFileSync(path.join(args.out, "matrix.json"), `${JSON.stringify(now, null, 2)}\n`);
  }
  console.log(`matrix: ${MATRIX_PANELS.map((p) => `${p} ${JSON.stringify(totals(now)[p])}`).join("\n        ")}`);
  // a frame read before it settled is not what the kiosk draws: its counts are no baseline and no comparison
  const unsettledFrames = Object.entries(matrixFrames).flatMap(([panel, fs]) => fs.filter((f) => f.unsettled).map((f) => `${f.frame} on ${panel}`));
  const unsettledNow = [...unsettledAt, ...unsettledFrames];
  if (unsettledNow.length) {
    console.error(`matrix: ${unsettledNow.length} frame(s) or stage(s) did not settle; the counts are not the kiosk's (run it again):\n  ${unsettledNow.join("\n  ")}`);
    process.exit(1);
  }
  if (args.cut) {
    fs.writeFileSync(file, `${JSON.stringify({ [FRAMES_KEY]: nowFrames, ...now }, null, 2)}\n`);
    console.log(`matrix: baseline written to ${path.relative(process.cwd(), file)}`);
    process.exit(0);
  }
  const base = splitBaseline(JSON.parse(fs.readFileSync(file, "utf8")));
  const sizes = compareFrames(base.frames, nowFrames);
  if (sizes.unrecorded.length) console.warn(`matrix: no frame count recorded for ${sizes.unrecorded.join(", ")}: re-cut to record frames`);
  // the counts are compared even when a frame count differs: a re-cut for the frames must not hide a count that rose with them
  const { rose, fell } = compareMatrix(base.counts, now);
  const line = (r) => `  ${r.panel}  ${r.widget}  ${r.kind}: ${r.was} -> ${r.now}`;
  if (fell.length) console.log(`matrix: ${fell.length} count(s) below the baseline (good): re-cut it with \`node tools/qa/report.mjs --vite --matrix --cut\`\n${fell.map(line).join("\n")}`);
  if (sizes.differ.length) {
    console.error(`matrix: a panel's frame count is not the baseline's:\n${sizes.differ.map((r) => `  ${r.panel}: ${r.was} -> ${r.now}`).join("\n")}`);
    if (rose.length) console.error(`matrix: ${rose.length} count(s) above the baseline:\n${rose.map(line).join("\n")}`);
    process.exit(1);
  }
  if (rose.length) {
    console.error(`matrix: ${rose.length} count(s) above the baseline:\n${rose.map(line).join("\n")}`);
    process.exit(1);
  }
  console.log("matrix: no count above the baseline");
  process.exit(0);
}
if (!frames.length) {
  console.error(`report: no frame matched${args.frame ? ` --frame ${args.frame}` : ""}${args.module ? ` (--module ${args.module})` : ""}`);
  process.exit(2);
}
if (skippedShots.length) console.warn(`report: no shot of ${skippedShots.length} ${skippedShots.length === 1 ? "frame" : "frames"} (not visible when it was due): ${skippedShots.join(", ")}`);
if (unsettled) console.warn(`report: ${unsettled} ${unsettled === 1 ? "stage" : "stages"} did not settle; read as they were`);

const checkedCount = frames.filter((f) => f.checked).length;
for (const f of frames) {
  delete f.box;
  delete f.checked;
  if (shots.has(f.frame)) f.shot = shots.get(f.frame);
}
const sum = (k) => frames.reduce((n, f) => n + f[k].length, 0);
const listed = args.all ? frames : frames.filter(wrong);
const report = {
  link: qaUrl(qa.base, params),
  look: look ? `${look}${variant ? `/${variant}` : ""}` : "none",
  panel,
  summary: {
    widgets: new Set(frames.map((f) => f.module)).size,
    frames: frames.length,
    checked: checkedCount,
    withIssues: frames.filter((f) => f.issues.length).length,
    withFlags: frames.filter((f) => f.flags.length).length,
    withEmpty: frames.filter((f) => f.empty).length,
    withNotes: frames.filter((f) => f.note).length,
    unsettled: frames.filter((f) => f.unsettled).length,
    openNotes: frames.filter(openNote).length,
    issues: sum("issues"),
    causes: causesOf(frames).length,
    flags: sum("flags"),
    looks: Object.fromEntries(LOOKS.map((k) => [k, frames.reduce((n, f) => n + (f.looks?.filter((x) => x.kind === k).length ?? 0), 0)])),
    clean: frames.filter((f) => !wrong(f)).length,
    listed: listed.length,
  },
  ...(frames.some((f) => f.issues.length) ? { causes: causesOf(frames) } : {}),
  frames: listed,
  ...(args.notes ? { notes: notesOf(args.notes, qa.base) } : {}),
  ...(shots.size || skippedShots.length ? { shots: { dir: shotDir, count: shots.size, ...(skippedShots.length ? { skipped: skippedShots } : {}) } } : {}),
};

/**
 * The report as text for the agent: the counts, a block per listed frame, the notes when asked for, the shots. The page's Copy for agent
 * (`src/qa/page/agent.ts`, `agentText`) writes the same lines from the page's own frames and findings; a change to one belongs in both.
 */
function markdown(r) {
  const s = r.summary;
  const lines = [
    `Widget QA report · look ${r.look} · panel ${r.panel || "the active screen's"}`,
    `${s.widgets} ${s.widgets === 1 ? "widget" : "widgets"}, ${s.frames} ${s.frames === 1 ? "frame" : "frames"}: ${s.withIssues} with issues, ${s.withFlags} with theme flags, ${s.withEmpty} empty, ${s.withNotes} with notes (${s.openNotes} open)${s.unsettled ? `, ${s.unsettled} read before settled` : ""}`,
  ];
  if (r.causes?.length) lines.push(`Causes (${r.causes.length}):`, ...r.causes.map((c) => `- ${c.module} · ${c.frames.join(", ")}: ${c.part ? `${c.part}${c.unnamed ? " (unnamed part)" : ""}: ` : ""}${c.text}  [${c.selector}]`));
  for (const f of r.frames) {
    lines.push(`- ${f.frame} (${f.size[0]}×${f.size[1]} px)${wrong(f) ? "" : ": clean"}`);
    for (const i of f.issues) lines.push(`  - Issue: ${i.part ? `${f.module} › ${i.part}${i.unnamed ? " (unnamed part)" : ""}: ` : ""}${i.text}  [${i.selector}]`);
    for (const i of f.accepted ?? []) lines.push(`  - Accepted: ${i.part ? `${f.module} › ${i.part}: ` : ""}${i.text}${i.reason ? ` (${i.reason})` : ""}  [${i.selector}]`);
    for (const x of f.looks ?? []) lines.push(`  - Looks: ${x.kind} ${x.title}${x.detail ? ` (${x.detail})` : ""}${x.evidence ? `  [${x.evidence}]` : ""}`);
    for (const x of f.flags) lines.push(`  - Flag: ${x.kind} ${x.prop} ${x.value}  [${x.at}]`);
    if (f.empty) lines.push(`  - Empty: ${f.empty}`);
    if (f.unsettled) lines.push(`  - Read before it settled: ${f.unsettled}`);
    if (f.note) lines.push(`  - Note: "${f.note}"${f.noteStatus === "fixed" ? " (fixed)" : ""}${f.noteAt ? ` · seen at ${f.noteAt}` : ""}`);
    lines.push(`  Open: ${f.link}`);
  }
  if (r.notes) lines.push("", `Notes (${r.notes.length}):`, ...r.notes.map((n) => `- ${n.ref} (${n.status}): "${n.text}"${n.at ? ` · seen at ${n.at}` : ""}\n  ${n.reproduce}`));
  const shot = r.frames.filter((f) => f.shot);
  if (shot.length) lines.push("", `Shots (${shot.length}):`, ...shot.map((f) => `- ${f.frame}: ${f.shot}`));
  return lines.join("\n");
}

if (args.out) {
  fs.mkdirSync(args.out, { recursive: true });
  fs.writeFileSync(path.join(args.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(args.out, "report.md"), `${markdown(report)}\n`);
}
if (args.md) console.log(markdown(report));
else console.log(JSON.stringify(report, null, 2));

const failing = failOn.filter((k) => report.summary[FAIL_ON[k]] > 0);
if (failing.length) {
  console.error(`report: ${failing.map((k) => `${report.summary[FAIL_ON[k]]} ${report.summary[FAIL_ON[k]] === 1 ? "frame" : "frames"} with ${k}`).join(", ")} (--fail-on ${failOn.join(",")})`);
  process.exit(1);
}

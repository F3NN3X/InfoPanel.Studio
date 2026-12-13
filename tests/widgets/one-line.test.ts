// Every built-in widget either draws a one-line form in a low strip (the default: Widget QA checks it) or says in its meta why it has none:
// `oneLine: false` with a one-line reason comment. This pins who opted out, so a new opt-out is a decision made here, with its reason.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modules } from "@/modules";

const OPTED_OUT = ["CoreHeatmap", "CustomGauge", "DayPlanner"];

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "__fixtures__" ? [] : sources(path.join(dir, e.name))) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));

describe("one-line forms", () => {
  it("every built-in has one, but the widgets that opted out", () => {
    const out = modules.filter((m) => m.oneLine === false).map((m) => m.id);
    expect(out.sort()).toEqual(OPTED_OUT);
    for (const m of modules) expect(m.oneLine === undefined || m.oneLine === false, m.id).toBe(true);
  });

  it("each opt-out says why in a comment on its `oneLine: false` line", () => {
    const lines = sources(path.resolve(__dirname, "../../src/widgets")).flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter((l) => /^\s*oneLine:\s*false/.test(l)));
    expect(lines).toHaveLength(OPTED_OUT.length);
    for (const l of lines) expect(l, l).toMatch(/oneLine:\s*false,\s*\/\/\s*\S.{10,}/);
  });
});

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { loadQuickJS } from "@/looks/pack-script/guest";
import { createWidgetGuest } from "@/widgets/scripted/guest";
import { checkTree, NODE_TYPES } from "@/widgets/scripted/schema";
import snapshot from "@/widgets/__fixtures__/snapshot.json";

// The author's side: the declarations name what the app accepts, and the example package runs in the real guest and draws a
// tree the schema takes whole.

const DTS = readFileSync("widgets/example/infopanel.d.ts", "utf8");
const SOURCE = readFileSync("widgets/example/widget.js", "utf8");

describe("infopanel.d.ts", () => {
  it("names exactly the nodes the schema accepts", () => {
    const props = DTS.slice(DTS.indexOf("interface Props"), DTS.indexOf("interface Definition"));
    const names = [...props.matchAll(/^ {4}([a-z]+): /gm)].map((m) => m[1]);
    expect([...names].sort()).toEqual([...NODE_TYPES].sort());
  });
});

describe("the example package", () => {
  let quickjs: QuickJSWASMModule;
  beforeAll(async () => {
    quickjs = await loadQuickJS();
  });

  it("draws every size from the fixture readings, and its controls and timer work", () => {
    const g = createWidgetGuest(quickjs, SOURCE);
    if ("fault" in g) throw new Error(g.message);
    const sensors = (snapshot as { sensors: Record<string, { value?: number; text?: string }> }).sensors;
    const data = Object.fromEntries(Object.entries(sensors).filter(([k]) => k.startsWith("libre.")).map(([k, v]) => [k, String(v.value ?? v.text ?? "")]));
    const mounted = g.step([{ k: "mount", id: "a", settings: { units: "c", warnAt: 80 } }]);
    expect(mounted.answers.a).toEqual({ every: 1000 });
    for (const size of ["xs", "sm", "md", "lg"] as const) {
      const out = g.step([{ k: "update", id: "a", data, box: { size, w: 600, h: 300 }, now: 0 }]);
      expect(out.fault).toBeUndefined();
      const answer = out.answers.a;
      if (!answer || "error" in answer) throw new Error(`${size}: ${JSON.stringify(answer)}`);
      const tree = checkTree(answer.tree);
      expect("refused" in tree, `${size}: ${JSON.stringify(tree)}`).toBe(false);
      expect(JSON.stringify(tree)).toContain("59");
    }
    const unitHandler = JSON.stringify((g.step([{ k: "tick", id: "a", now: Date.UTC(2026, 0, 1, 9, 5) }]).answers.a as { tree: unknown }).tree).match(/"onChange":(\d+)/)?.[1];
    expect(unitHandler).toBeDefined();
    const f = g.step([{ k: "event", id: "a", handler: Number(unitHandler), payload: { value: "f" }, now: 1 }]).answers.a as { tree: unknown };
    expect(JSON.stringify(f.tree)).toContain("°F");
    g.dispose();
  });
});

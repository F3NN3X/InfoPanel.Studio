import { stablePath } from "./stable-path.mjs";

// One cause per kind, element and edge: the report's issues as `groupFindings` (src/qa/engine/groups.ts) groups them on the page. Pure.

/** What makes two issues one cause (the same as `groupFindings`, src/qa/engine/groups.ts): module, kind, element (its part where named, else its path without `[part]` names) and edge(s). */
const causeKey = (module, i) => [module, i.kind, i.part && !i.unnamed ? `part:${i.part}` : `path:${stablePath(i.selector)}`, [...i.edges].sort().join(",")].join("|");

/** The issues of the listed frames as causes: each kind, element and edge once, with every frame it is in, worst amount first in each. */
export function causesOf(listed) {
  const causes = new Map();
  for (const f of listed) {
    for (const i of f.issues) {
      const key = causeKey(f.module, i);
      const c = causes.get(key) ?? { module: f.module, kind: i.kind, ...(i.part ? { part: i.part } : {}), ...(i.unnamed ? { unnamed: true } : {}), selector: i.selector, edges: i.edges, text: i.text, worst: i, frames: [] };
      if (i.dx + i.dy > c.worst.dx + c.worst.dy) Object.assign(c, { text: i.text, worst: i });
      c.frames.push(f.key);
      causes.set(key, c);
    }
  }
  return [...causes.values()].map(({ worst: _, ...c }) => c);
}

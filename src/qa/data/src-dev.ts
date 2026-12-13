import path from "node:path";
import { parseAst, type Plugin } from "vite";

/**
 * Widget QA's source locations (v3 4.1): under `npm run dev` each host element a widget's JSX makes carries
 * `data-src="<repo-relative file>:<line>"`, which the inspector shows for a picked element. Node only, loaded by vite.config.ts and
 * never by the app: `apply: "serve"` with no vitest, so a build (the kiosk, the studio, the app's debug server) and the tests' rendered
 * markup never have it. Text goes in after a tag's name, so lines are the file's own.
 */

/** The widgets' files, as a module id (forward slashes) names them. */
const WIDGET_FILE = /\/src\/widgets\/.*\.(tsx|jsx)$/;

interface Node {
  type?: string;
  start?: number;
  end?: number;
  name?: Node & { name?: string };
  openingElement?: Node;
  attributes?: Node[];
  [key: string]: unknown;
}

/** `code` (a widget's TSX) with `data-src="<file>:<line>"` on every host element (a lowercase tag) that has none; undefined when none needs it. */
export function stampSource(code: string, file: string): string | undefined {
  const lines = [0];
  for (let i = code.indexOf("\n"); i >= 0; i = code.indexOf("\n", i + 1)) lines.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    for (let hi = lines.length - 1; lo < hi; ) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const at: { offset: number; text: string }[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const n = node as Node;
    if (n.type === "JSXOpeningElement" && n.name?.type === "JSXIdentifier" && /^[a-z]/.test(n.name.name ?? "") && n.name.end !== undefined && n.start !== undefined) {
      const stamped = (n.attributes ?? []).some((a) => a.type === "JSXAttribute" && a.name?.name === "data-src");
      if (!stamped) at.push({ offset: n.name.end, text: ` data-src="${file}:${lineOf(n.start)}"` });
    }
    for (const key of Object.keys(n)) if (key !== "type" && key !== "start" && key !== "end") visit(n[key]);
  };
  visit(parseAst(code, { lang: "tsx" }));
  if (!at.length) return undefined;
  return at.sort((a, b) => b.offset - a.offset).reduce((out, { offset, text }) => out.slice(0, offset) + text + out.slice(offset), code);
}

/** The dev server's transform: stamps the widgets' files (`src/widgets/**`). */
export const qaSource = (root: string): Plugin => ({
  name: "qa-data-src",
  apply: (_config, { command }) => command === "serve" && !process.env.VITEST,
  enforce: "pre",
  transform(code, id) {
    const file = id.split("?")[0].replace(/\\/g, "/");
    if (!WIDGET_FILE.test(file)) return;
    const stamped = stampSource(code, path.relative(root, file).replace(/\\/g, "/"));
    return stamped ? { code: stamped, map: null } : undefined;
  },
});

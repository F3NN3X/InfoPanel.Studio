// The public docs name things the code decides: how many widgets and templates there are, which Node the tools accept,
// and which files and scripts a reader is told to open or run. This keeps the numbers and the local targets honest; it does
// not read the prose around them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SCREEN_TEMPLATES } from "@/lib/screen-templates/catalog";
import { WIDGET_ORDER } from "@/widgets/order";

const read = (file: string) => readFileSync(file, "utf8");
const readme = read("README.md");
// docs/themely-contract.md is a mirror of another repository's document: its links and commands are that repository's.
const DOCS = readdirSync("docs")
  .filter((f) => f.endsWith(".md") && f !== "themely-contract.md")
  .map((f) => `docs/${f}`)
  .concat("docs/desktop/README.md");
const GUIDES = ["README.md", ...DOCS];
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
// Text the product shows or ships, and the docs: the places a stale "run tools/…" has lived. Dated mirrors are history.
const SHIPPED = tracked.filter(
  (f) =>
    /^(src|docs|tests\/fixtures\/widget-specs)\//.test(f) &&
    /\.(ts|tsx|md|json)$/.test(f) &&
    f !== "docs/themely-contract.md" &&
    f !== "src/help/generated.ts" &&
    !f.includes("/__fixtures__/"),
);

/** The text with fenced code blocks removed, so an example's paths are not read as links. */
const prose = (text: string) => text.replace(/^```[\s\S]*?^```/gm, "");

describe("README's counts", () => {
  it("names the built-in widgets the registry holds", () => {
    expect(Number(/(\d+) widgets for/.exec(readme)?.[1])).toBe(WIDGET_ORDER.length);
  });

  it("names the screen templates the catalog holds", () => {
    expect(Number(/(\d+) screen templates/.exec(readme)?.[1])).toBe(SCREEN_TEMPLATES.length);
  });

  it("says which Node versions the test tools accept, and is re-read when the lockfile's range changes", () => {
    const engines = JSON.parse(read("package-lock.json")).packages["node_modules/vitest"].engines.node as string;
    // README.md and docs/desktop/README.md state this range in words (22 from 22.12, 24, 26 or newer): change them with it.
    expect(engines).toBe("^22.12.0 || ^24.0.0 || >=26.0.0");
    expect(readme).toContain("Node 22 from 22.12, Node 24, and Node 26 or newer");
    expect(read("docs/desktop/README.md")).toContain("22 from 22.12, 24, and 26 or newer");
  });
});

describe("what the docs point at exists", () => {
  it("every relative link in the README and the guides resolves to a file", () => {
    const missing: string[] = [];
    for (const file of GUIDES) {
      for (const [, target] of prose(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^([a-z]+:|#|\/)/i.test(target)) continue;
        const resolved = path.join(path.dirname(file), decodeURIComponent(target.split("#")[0]));
        if (!existsSync(resolved)) missing.push(`${file}: ${target}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every tools/*.mjs path the product copy and the docs name exists", () => {
    const missing: string[] = [];
    for (const file of [...SHIPPED, "README.md"]) {
      for (const [, script] of read(file).matchAll(/\b(tools\/[\w./-]+\.(?:mjs|cjs))\b/g)) if (!existsSync(script)) missing.push(`${file}: ${script}`);
    }
    expect(missing).toEqual([]);
  });

  it("every `node tools/…` command in them, and every `npm run …` of the README and the desktop guide, exists", () => {
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    const missing: string[] = [];
    for (const file of GUIDES) {
      const text = read(file);
      for (const [, script] of text.matchAll(/\bnode (tools\/[\w./-]+\.(?:mjs|cjs|js))/g)) if (!existsSync(script)) missing.push(`${file}: ${script}`);
      // The author guides' `npm run check` belongs to the package toolkit repositories they describe, not to this one.
      if (file === "README.md" || file === "docs/desktop/README.md") {
        for (const [, name] of text.matchAll(/\bnpm run ([\w:-]+)/g)) if (!(name in scripts)) missing.push(`${file}: npm run ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

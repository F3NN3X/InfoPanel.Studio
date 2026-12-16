// `npm run audit:unused`: report-only. Lists tracked src/ and lab/ files no entry reaches, files only tests reach, and
// exports whose name occurs once in every tracked text file. Prints, exits 0, never deletes and gates nothing. A hit is a
// candidate to check by hand (strings, Vite injection and generated code hide uses from a word scan); KEEPS are known not-dead.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Entries, each with why it is one. A file reached from any of these (or from a `.html` script tag) is in use.
const ENTRIES = [
  [/^(src|lab\/[^/]+)\/(main|settings\/main|help\/main|touch-overlay\/main|agent-prompt\/main)\.tsx?$/, "page mains named by the html entries"],
  [/(^|\/)(vite|vite\.settings|playwright|vitest)\.config\.ts$|\/setup\.ts$/, "tool configs and test setup files"],
  [/^(tools|scripts)\/|^lab\/[^/]+\/(scripts|tools)\//, "CLIs run from package.json scripts"],
  [/^tests\/fixtures\/packs\//, "fixture packs loaded by glob in tests"],
];
const TESTS = /^(tests\/|.*\.test\.tsx?$)/; // reach counts as "only tests"
// Known keeps: not findings, with the reason.
const KEEPS = [
  [/^src\/components\/ui\/audiocn\//, "vendored from audiocn, kept close to upstream"],
  [/^src\/lib\/audio\/(bands|decibels|frame-source)\.ts$/, "audiocn-era helpers beside the vendored views"],
  [/(^|\/)[^/]*generated[^/]*\.ts$|^src\/widgets\/(registry|widget-presets-data)\.ts$/, "written by tools/widgets/generate.mjs"],
  [/^src\/widgets\/lazy-widget\.tsx$/, "`loadAll` is injected by vite.config.ts as a string"],
  [/^src\/widgets\/define\.ts$/, "`PackageWidgetDefinition` is the documented package contract"],
];
const KEEP_NAMES = new Set(["loadAll", "PackageWidgetDefinition"]);

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter(Boolean);
const files = git("ls-files").filter((f) => f !== "CHANGELOG.md" && fs.existsSync(f));
const isCode = (f) => /\.(tsx?|mjs|js)$/.test(f);
const text = new Map(files.filter((f) => /\.(tsx?|mjs|js|html|json|md|css|toml|rs)$/.test(f)).map((f) => [f, fs.readFileSync(f, "utf8")]));
const set = new Set(files);
const keepOf = (f) => KEEPS.find(([re]) => re.test(f))?.[1];

function resolve(from, spec) {
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
  if (!base) return [];
  const tries = [base, ...[".ts", ".tsx", ".js", ".mjs", ".json"].map((e) => base + e), ...["ts", "tsx", "js"].map((e) => `${base}/index.${e}`)];
  return tries.filter((t) => set.has(t));
}
function edges(f) {
  const s = text.get(f) ?? "";
  const specs = [...s.matchAll(/(?:from|import\s*\(?|new URL\()\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  const out = specs.flatMap((sp) => resolve(f, sp));
  for (const m of s.matchAll(/import\.meta\.glob\(\s*\[?\s*["'`]([^"'`]+)["'`]/g)) {
    const pat = m[1].startsWith("@/") ? `src/${m[1].slice(2)}` : path.posix.join(path.posix.dirname(f), m[1]);
    const re = new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\//g, "(.*/)?").replace(/\*/g, "[^/]*")}$`);
    out.push(...files.filter((x) => re.test(x)));
  }
  return out;
}
function reach(starts) {
  const seen = new Set(starts);
  for (const f of seen) if (isCode(f)) for (const t of edges(f)) seen.add(t);
  return seen;
}

const htmlEntries = files.filter((f) => f.endsWith(".html")).flatMap((f) =>
  [...text.get(f).matchAll(/src="([^"]+\.tsx?)"/g)].map((m) => path.posix.join(path.posix.dirname(f), m[1].replace(/^\//, ""))).filter((p) => set.has(p) || set.has(p.replace(/^[^/]+\//, ""))).map((p) => (set.has(p) ? p : p.replace(/^[^/]+\//, ""))));
const entries = [...new Set([...htmlEntries, ...files.filter((f) => ENTRIES.some(([re]) => re.test(f)) && !TESTS.test(f))])];
const prod = reach(entries);
const all = reach([...entries, ...files.filter((f) => TESTS.test(f) && isCode(f))]);

const scope = files.filter((f) => /^(src|lab)\/.*\.(tsx?|mjs)$/.test(f) && !TESTS.test(f) && !f.endsWith(".d.ts"));
const dead = scope.filter((f) => !all.has(f));
const testOnly = scope.filter((f) => all.has(f) && !prod.has(f));

const words = new Map();
for (const s of text.values()) for (const w of s.match(/[A-Za-z_$][\w$]*/g) ?? []) words.set(w, (words.get(w) ?? 0) + 1);
const EXPORT = /^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
const once = scope.filter((f) => !/\.generated\./.test(f)).flatMap((f) =>
  [...text.get(f).matchAll(EXPORT)].filter((m) => words.get(m[1]) === 1).map((m) => [f, m[1]]));

const show = (title, rows) => console.log(`\n${title} (${rows.length})\n${rows.map((r) => `  ${r}`).join("\n") || "  none"}`);
const split = (rows, of) => [rows.filter((r) => !of(r)), rows.filter(of)];
console.log(`audit:unused (report only; ${scope.length} files in scope)\nEntries:\n${ENTRIES.map(([re, why]) => `  ${re} - ${why}`).join("\n")}\n  html script tags (${htmlEntries.length}) - the pages' own mains`);
const [d, dk] = split(dead, keepOf);
const [t, tk] = split(testOnly, keepOf);
const [o, ok] = split(once, ([f, n]) => keepOf(f) || KEEP_NAMES.has(n));
show("Files no entry or test reaches", d);
show("Files only tests reach", t);
show("Exports named once in the whole tree", o.map(([f, n]) => `${f}  ${n}`));
show("Keeps (known, not findings)", [...dk, ...tk].map((f) => `${f}  ${keepOf(f)}`).concat(ok.map(([f, n]) => `${f}  ${n}  ${keepOf(f) ?? "named keep"}`)));

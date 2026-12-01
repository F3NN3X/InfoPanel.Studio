// Writes the widget SDK's types, one downloadable .d.ts (Phase 6a; Gate 0 answer 6), from the real types: TypeScript emits the
// declarations of src/widgets/sdk.ts and of every file its declarations name, and each becomes a `declare module
// "infopanel-studio/<path>"` block; `infopanel-studio/widget-sdk` is the entry. The file is checked to compile before it is written.
//   node tools/widgets/sdk-types.mjs           write public/widget-sdk/infopanel-widget-sdk.d.ts
//   node tools/widgets/sdk-types.mjs --check   exit 1 when it is out of date
// Its header lists each source file with the SHA-256 of its text (line ends as LF): tests/tools/widgets/sdk-types.test.mjs fails,
// without running TypeScript, when one of them changed and the file was not written again. TypeScript is the project's own (7, the
// native `tsc`), run as a command.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..").replace(/\\/g, "/");
export const OUT = "public/widget-sdk/infopanel-widget-sdk.d.ts";
const ENTRY = "src/widgets/sdk";
const NS = "infopanel-studio";

/** The SHA-256 of a source file's text with LF line ends. */
export const sourceHash = (rel) => createHash("sha256").update(readFileSync(join(root, rel), "utf8").replace(/\r\n/g, "\n")).digest("hex");

/** The `// source <path> <sha256>` lines of a written SDK file. */
export const listedSources = (text) => [...text.matchAll(/^\/\/ source (\S+) ([0-9a-f]{64})$/gm)].map((m) => ({ path: m[1], sha256: m[2] }));

/**
 * The project's own compiler, TypeScript 7 (the native `tsc`), run as a command: it has no compiler API in JS, so the tool writes a
 * tsconfig into `.cache/<dir>`, runs `tsc -p` on it and reads what it wrote. The options are the app's (tsconfig.json), with paths
 * absolute so the config may live anywhere.
 */
const TSC = join(root, "node_modules", "typescript", "bin", "tsc");
const OPTIONS = {
  target: "es2022",
  module: "esnext",
  moduleResolution: "bundler",
  jsx: "react-jsx",
  strict: true,
  skipLibCheck: true,
  paths: { "@/*": [`${root}/src/*`] },
  rootDir: root,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  types: [],
  lib: ["es2022", "dom", "dom.iterable"],
};

/**
 * Runs `tsc` in `.cache/<dir>` (emptied first) on `files`: paths, or `{ name: text }` written there first. Its exit status and its
 * output, one diagnostic per line (`--pretty false`: `<file>(<line>,<col>): error TS<n>: …`).
 */
function tsc(dir, files, options) {
  const at = join(root, ".cache", dir);
  rmSync(at, { recursive: true, force: true });
  mkdirSync(at, { recursive: true });
  const list = Array.isArray(files) ? files : Object.entries(files).map(([name, text]) => (writeFileSync(join(at, name), text), `${at}/${name}`));
  const config = join(at, "tsconfig.json");
  writeFileSync(config, JSON.stringify({ compilerOptions: options, files: list }, null, 1));
  const run = spawnSync(process.execPath, [TSC, "-p", config, "--pretty", "false"], { cwd: root, encoding: "utf8" });
  if (run.error) throw run.error;
  return { status: run.status, lines: `${run.stdout}${run.stderr}`.split(/\r?\n/).filter((l) => l.trim()) };
}

/** Every file under `dir`, as paths relative to it with `/`. */
const filesUnder = (dir, rel = "") =>
  readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(dir, posix.join(rel, e.name)) : [posix.join(rel, e.name)]));

/** The SDK file's text. */
export function generate() {
  const out = join(root, ".cache", "widget-sdk-emit", "out");
  const run = tsc("widget-sdk-emit", [`${root}/${ENTRY}.ts`], { ...OPTIONS, declaration: true, emitDeclarationOnly: true, outDir: out });
  if (run.status !== 0 || run.lines.length) throw new Error(`tsc could not emit the SDK's declarations:\n${run.lines.join("\n") || `exit ${run.status}`}`);
  const emitted = new Map(
    filesUnder(out)
      .filter((f) => f.endsWith(".d.ts"))
      .map((f) => [f.replace(/\.d\.ts$/, ""), readFileSync(join(out, f), "utf8").replace(/\r\n/g, "\n")]),
  );
  if (!emitted.has(ENTRY)) throw new Error(`tsc wrote no ${ENTRY}.d.ts`);
  const resolve = (from, spec) => {
    const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? posix.normalize(posix.join(posix.dirname(from), spec)) : null;
    if (base === null) return null;
    const path = base.replace(/\.(tsx?|js)$/, "");
    if (emitted.has(path)) return path;
    if (emitted.has(`${path}/index`)) return `${path}/index`;
    throw new Error(`${from}: ${spec} is not a file of the app`);
  };
  // The files the entry's declarations reach, in the order they are first named.
  const order = [];
  const queue = [ENTRY];
  while (queue.length) {
    const file = queue.shift();
    if (order.includes(file)) continue;
    order.push(file);
    for (const m of emitted.get(file).matchAll(/(?:from |import\()"([^"]+)"/g)) {
      const next = resolve(file, m[1]);
      if (next) queue.push(next);
    }
  }
  const sourceOf = (file) => [".ts", ".tsx"].map((ext) => `${file}${ext}`).find((p) => existsSync(join(root, p)));
  const blocks = order.map((file) => {
    const body = emitted
      .get(file)
      .replace(/^\/\/\/ <reference .*\n/gm, "")
      .replace(/(from |import\()"([^"]+)"/g, (all, head, spec) => {
        const target = resolve(file, spec);
        return target ? `${head}"${NS}/${target}"` : all;
      })
      .replace(/^(export )?declare /gm, "$1")
      .replace(/[ \t]+$/gm, "")
      .trimEnd()
      .replace(/^(?=.)/gm, "  ");
    return `declare module "${NS}/${file}" {\n${body}\n}\n`;
  });
  const sources = order.map(sourceOf).sort();
  return [
    "// InfoPanel Studio widget SDK: the types a code widget is built against (`defineWidget`, the bundle's contract, its props,",
    "// settings and primitives). Import from \"infopanel-studio/widget-sdk\"; the types name React's from your own @types/react.",
    `// Generated by tools/widgets/sdk-types.mjs from ${ENTRY}.ts. Do not edit: run \`node tools/widgets/sdk-types.mjs\`.`,
    ...sources.map((p) => `// source ${p} ${sourceHash(p)}`),
    "",
    `declare module "${NS}/widget-sdk" {\n  export * from "${NS}/${ENTRY}";\n}\n`,
    ...blocks,
  ].join("\n");
}

/** The TypeScript errors of an SDK file's text used the way a widget would use it, or `[]`. */
export function compileErrors(text) {
  const use = 'import { defineWidget, type WidgetBundle } from "infopanel-studio/widget-sdk";\nconst bundle: WidgetBundle = (sdk) => sdk.defineWidget({ name: "x", reads: ["cpu."], defaultSize: [2, 2], render: ({ sensors }) => sdk.React.createElement(sdk.Ring, { value: sensors["cpu.load"]?.value }) });\nexport const used = [defineWidget, bundle];\n';
  const { paths: _paths, ...options } = OPTIONS;
  const run = tsc("widget-sdk-check", { "sdk.d.ts": text, "use.ts": use }, { ...options, rootDir: undefined, skipLibCheck: false, noEmit: true, types: ["react"], typeRoots: [`${root}/node_modules/@types`] });
  // its own errors: those in the two files, and any that names no file (a bad option); React's own types are not this tool's
  const located = /^(.*)\(\d+,\d+\): error /;
  const own = run.lines.filter((l) => (located.test(l) ? l.replace(/\\/g, "/").match(located)[1].includes(".cache/widget-sdk-check/") : /\berror\b/i.test(l)));
  // a failed run with nothing of its own to show still fails, with what tsc printed
  return own.length || run.status === 0 ? own : run.lines.length ? run.lines : [`tsc exited ${run.status}`];
}

function main(args) {
  const text = generate();
  const errors = compileErrors(text);
  if (errors.length) {
    console.error(`the generated SDK does not compile:\n${errors.slice(0, 20).join("\n")}`);
    return 1;
  }
  const path = join(root, OUT);
  if (args.includes("--check")) {
    const stale = !existsSync(path) || readFileSync(path, "utf8").replace(/\r\n/g, "\n") !== text;
    if (stale) console.error(`${OUT} is out of date: run node tools/widgets/sdk-types.mjs`);
    return stale ? 1 : 0;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  console.log(`wrote ${OUT} (${text.length} bytes)`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exitCode = main(process.argv.slice(2));

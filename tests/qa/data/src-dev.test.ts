import path from "node:path";
import { describe, expect, it } from "vitest";
import { qaSource, stampSource } from "@/qa/data/src-dev";

const FILE = "src/widgets/clock/view.tsx";

describe("the dev-only source stamp", () => {
  it("puts data-src with the file and the line on each host element, and none on a component", () => {
    const code = ["export const A = () => (", "  <div className=\"a\">", "    <Card>", "      <span>{x}</span>", "    </Card>", "    <br />", "  </div>", ");"].join("\n");
    const out = stampSource(code, FILE)!;
    expect(out).toContain(`<div data-src="${FILE}:2" className="a">`);
    expect(out).toContain(`<span data-src="${FILE}:4">`);
    expect(out).toContain(`<br data-src="${FILE}:6" />`);
    expect(out).toContain("<Card>");
    // lines stay the file's own: text goes in within a line
    expect(out.split("\n")).toHaveLength(code.split("\n").length);
  });

  it("reads TypeScript and leaves an element that has its own data-src, member tags and fragments alone", () => {
    const code = `const a = <T,>(p: Props<T>): JSX.Element => <><motion.div /><i data-src="mine" /><b {...p} /></>;`;
    const out = stampSource(code, FILE)!;
    expect(out).toContain('<i data-src="mine" />');
    expect(out).toContain("<motion.div />");
    expect(out).toContain(`<b data-src="${FILE}:1" {...p} />`);
  });

  it("is none for a file with no host element", () => {
    expect(stampSource("export const n = 1;", FILE)).toBeUndefined();
    expect(stampSource("export const A = () => <Card />;", FILE)).toBeUndefined();
  });

  it("stamps in a dev server's transform of a widget file only, never under vitest or in a build", () => {
    const plugin = qaSource(process.cwd()) as unknown as { apply: (c: unknown, e: { command: string }) => boolean; transform: (code: string, id: string) => { code: string } | undefined };
    // vitest sets VITEST: the rendered markup the tests read has no data-src
    expect(plugin.apply({}, { command: "serve" })).toBe(false);
    const old = process.env.VITEST;
    delete process.env.VITEST;
    try {
      expect(plugin.apply({}, { command: "serve" })).toBe(true);
      expect(plugin.apply({}, { command: "build" })).toBe(false);
    } finally {
      process.env.VITEST = old;
    }
    const code = "export const A = () => <div />;";
    const at = (file: string) => path.join(process.cwd(), file);
    expect(plugin.transform(code, `${at("src/widgets/clock/view.tsx")}?t=1`)?.code).toContain('data-src="src/widgets/clock/view.tsx:1"');
    expect(plugin.transform(code, at("src/qa/page/Inspector.tsx"))).toBeUndefined();
    expect(plugin.transform(code, at("src/widgets/clock/view.ts"))).toBeUndefined();
  });
});

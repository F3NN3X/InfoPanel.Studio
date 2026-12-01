// The widget SDK's .d.ts (public/widget-sdk/, written by tools/widgets/sdk-types.mjs) stays in step with the types it is made from:
// its header lists every source file with the hash of its text, so a change to any of them without writing the file again fails
// here, without running TypeScript (the generator itself checks that the file compiles before it writes it, used as a bundle uses it).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { listedSources, OUT, sourceHash } from "../../../tools/widgets/sdk-types.mjs";

const text = readFileSync(new URL(`../../../${OUT}`, import.meta.url), "utf8");

describe("widget SDK types", () => {
  it("name the SDK entry and declare the bundle's contract (Phase 6b: its own types, not the app's internals)", () => {
    const paths = listedSources(text).map((s) => s.path);
    expect(paths).toContain("src/widgets/sdk.ts");
    expect(text).toContain('declare module "infopanel-studio/widget-sdk"');
    for (const name of ["defineWidget", "WidgetBundle", "WidgetSdk", "CodeWidgetDefinition", "CodeWidgetProps"]) expect(text).toContain(name);
    expect(paths.filter((p) => p !== "src/widgets/sdk.ts"), "the SDK names no internal module").toEqual([]);
  });

  it("stay a small download (6a Q1: under 60 KB)", () => {
    expect(Buffer.byteLength(text)).toBeLessThan(60_000);
  });

  it("were written from the sources as they are now (else: node tools/widgets/sdk-types.mjs)", () => {
    const stale = listedSources(text).filter((s) => !existsSync(new URL(`../../../${s.path}`, import.meta.url)) || sourceHash(s.path) !== s.sha256);
    expect(stale.map((s) => s.path)).toEqual([]);
  });
});

// The tool itself, run on the project's TypeScript 7 (`tsc` as a command; it has no compiler API in JS): the hashes above pass without
// TypeScript, so a compiler the tool cannot drive only shows when it runs.
describe("the SDK types tool", () => {
  it("runs, compiles the SDK and finds it up to date", async () => {
    const { spawnSync } = await import("node:child_process");
    const run = spawnSync(process.execPath, ["tools/widgets/sdk-types.mjs", "--check"], { encoding: "utf8" });
    expect(run.stderr + run.stdout, "the tool's output").not.toMatch(/Error|does not compile|out of date/);
    expect(run.status).toBe(0);
  }, 120_000);

  it("writes the file exactly as it is committed", async () => {
    const { generate } = await import("../../../tools/widgets/sdk-types.mjs");
    expect(generate()).toBe(text.replace(/\r\n/g, "\n"));
  }, 120_000);

  it("finds the SDK clean, and catches one a widget cannot build against", async () => {
    const { compileErrors } = await import("../../../tools/widgets/sdk-types.mjs");
    expect(compileErrors(text)).toEqual([]);
    expect(compileErrors(text.replaceAll("defineWidget", "defineWidgetX")).join("\n")).toMatch(/use\.ts\(\d+,\d+\): error TS\d+: .*defineWidget/);
    expect(compileErrors(`${text}\ndeclare module "infopanel-studio/x" { const a: number; export const b: typeof a & "s" = 1; }\n`).join("\n")).toMatch(/sdk\.d\.ts\(\d+,\d+\): error TS\d+/);
    expect(compileErrors(`${text}\n}}}\n`).length).toBeGreaterThan(0);
  }, 120_000);
});

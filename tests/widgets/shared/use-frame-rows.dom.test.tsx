// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useFrameRows } from "@/widgets/shared/use-frame-rows";

const rows = (n: number, ms = 7) => Array.from({ length: n }, () => ms);

/** The hook over a series of renders, with a clock the test moves. */
function run() {
  let t = 0;
  const initialProps: { rows: number[]; idle?: boolean } = { rows: [] };
  const hook = renderHook((p: { rows: number[]; idle?: boolean }) => useFrameRows(p.rows, p.idle ?? false, 143, () => t), { initialProps });
  return { hook, at: (ms: number) => (t = ms) };
}

describe("the per-frame mode of the frame-time graphs", () => {
  it("starts at 30 rows, not before", () => {
    const { hook } = run();
    hook.rerender({ rows: rows(29) });
    expect(hook.result.current).toBeUndefined();
    hook.rerender({ rows: rows(30) });
    expect(hook.result.current).toHaveLength(30);
  });

  it("keeps going through a thin table for three seconds, then leaves", () => {
    const { hook, at } = run();
    hook.rerender({ rows: rows(60) });
    at(1000);
    hook.rerender({ rows: rows(5) });
    expect(hook.result.current).toHaveLength(5);
    at(3900);
    hook.rerender({ rows: rows(5) });
    expect(hook.result.current).toBeDefined();
    at(4100);
    hook.rerender({ rows: rows(5) });
    expect(hook.result.current).toBeUndefined();
  });

  it("a table that fills again within the hold resets it", () => {
    const { hook, at } = run();
    hook.rerender({ rows: rows(60) });
    at(1000);
    hook.rerender({ rows: rows(5) });
    at(2000);
    hook.rerender({ rows: rows(20) });
    at(6000);
    hook.rerender({ rows: rows(20) });
    expect(hook.result.current).toHaveLength(20);
  });

  it("leaves at once for no table, or while idle", () => {
    const { hook } = run();
    hook.rerender({ rows: rows(60) });
    hook.rerender({ rows: [] });
    expect(hook.result.current).toBeUndefined();
    hook.rerender({ rows: rows(60) });
    expect(hook.result.current).toHaveLength(60);
    hook.rerender({ rows: rows(60), idle: true });
    expect(hook.result.current).toBeUndefined();
  });

  it("checks each row against the frame rate: a row far under the average becomes the average", () => {
    const { hook } = run();
    hook.rerender({ rows: [...rows(40), 0.5, 40] });
    const out = hook.result.current!;
    expect(out.at(-2)).toBeCloseTo(1000 / 143, 5);
    expect(out.at(-1)).toBe(40);
  });
});

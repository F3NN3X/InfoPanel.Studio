// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ownsKeys } from "@/qa/page/keys";

describe("qa page keys in the DOM", () => {
  it("leaves the page's keys to a field, a tab list and a radio group", () => {
    document.body.innerHTML = `<input id="i"><div role="tablist"><button id="t"></button></div><div role="radiogroup"><button id="r"></button></div><button id="b"></button>`;
    const el = (id: string) => document.getElementById(id);
    expect(ownsKeys(el("i"))).toBe(true);
    expect(ownsKeys(el("t"))).toBe(true);
    expect(ownsKeys(el("r"))).toBe(true);
    expect(ownsKeys(el("b"))).toBe(false);
    expect(ownsKeys(null)).toBe(false);
  });
});

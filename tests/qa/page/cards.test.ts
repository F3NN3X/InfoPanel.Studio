import { describe, expect, it } from "vitest";
import type { Finding } from "@/qa/engine";
import { cardsOf } from "@/qa/page/cards";

const labels = new Map([["W@1x1", "1x1"], ["W@2x1", "2x1"], ["W@3x1", "3x1"]]);
const clip = (frameKey: string, over: Partial<Finding> = {}): Finding => ({ id: `overflow-${frameKey.length}${frameKey.slice(-3).replace(/\D/g, "0")}0000`.slice(0, 17), kind: "overflow", severity: "error", widget: "W", frameKey, title: "9 px cut off at the bottom", evidence: "card > header[header.value]", part: "header.value", issue: "clipped", edges: ["bottom"], dx: 0, dy: 9, ...over });

describe("cardsOf", () => {
  it("makes one card of a cause at several sizes, named by its part, each size labelled and selectable by its frame", () => {
    const { items } = cardsOf([clip("W@1x1", { id: "overflow-aaaaaaa1" }), clip("W@2x1", { id: "overflow-aaaaaaa2", dy: 4, title: "4 px cut off at the bottom" }), clip("W@3x1", { id: "overflow-aaaaaaa3", part: "body", evidence: "card > body" })], labels);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ widget: "W", severity: "error", kind: "overflow", title: "9 px cut off at the bottom", part: { name: "W › header.value", domPath: "card > header[header.value]", named: true } });
    expect(items[0].frames).toEqual([{ key: "W@1x1", label: "1x1", accepted: false }, { key: "W@2x1", label: "2x1", accepted: false }]);
    expect(items[0].accepted).toBeUndefined();
  });

  it("leaves the notes out, says an unnamed element is unnamed, and keeps the engine's cause behind each card for Accept", () => {
    const note: Finding = { id: "note-00000001", kind: "note", severity: "info", widget: "W", frameKey: "W@1x1", title: "A note" };
    const unnamed = clip("W@1x1", { id: "overflow-bbbbbbb1", part: "header > span", unnamed: true });
    const { items, causes } = cardsOf([note, unnamed], labels);
    expect(items).toHaveLength(1);
    expect(items[0].part).toMatchObject({ name: "W › header > span", named: false });
    expect(causes.get(items[0].id)?.members).toEqual([unnamed]);
  });

  it("is Accepted, with its reason, only once every size is; a part-accepted cause is open and marks the sizes that are", () => {
    const one = clip("W@1x1", { id: "overflow-ccccccc1", accepted: true, reason: "known" });
    const two = clip("W@2x1", { id: "overflow-ccccccc2" });
    const [partly] = cardsOf([one, two], labels).items;
    expect(partly.accepted).toBeUndefined();
    expect(partly.frames.map((f) => f.accepted)).toEqual([true, false]);
    const [all] = cardsOf([one, { ...two, accepted: true }], labels).items;
    expect(all.accepted).toEqual({ reason: "known" });
  });

  it("names a finding with no part by its widget, with its path under it", () => {
    const flag: Finding = { id: "flag-ddddddd1", kind: "flag", severity: "warn", widget: "W", frameKey: "W@1x1", title: "Text 3.1:1", evidence: "div.mt-auto", flag: "contrast" };
    expect(cardsOf([flag], labels).items[0]).toMatchObject({ severity: "warn", kind: "flag", part: { name: "W", domPath: "div.mt-auto", named: true } });
  });
});

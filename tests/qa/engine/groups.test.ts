import { describe, expect, it } from "vitest";
import { groupFindings } from "@/qa/engine/groups";
import { issueFindings, noteFindings, type Finding } from "@/qa/engine/findings";
import type { Issue } from "@/qa/engine/probe";

const at = (span: string, i: Issue, widget = "CodingAgents") => issueFindings({ key: `${widget}@${span}`, widget }, [i])[0];
const cut = (dy: number, edges: Issue["edges"] = ["bottom"]): Issue => ({ kind: "clipped", selector: "div[header] > span[value]:nth-child(1)", dx: 0, dy, edges });

describe("qa engine findings: groups", () => {
  it("makes one group of the same kind, element and edge across sizes, worst amount first", () => {
    const found = [at("1x1", cut(9)), at("2x1", cut(9)), at("3x1", cut(11))];
    const groups = groupFindings(found);
    expect(groups).toHaveLength(1);
    expect(groups[0].frameKeys).toEqual(["CodingAgents@1x1", "CodingAgents@2x1", "CodingAgents@3x1"]);
    expect(groups[0].members).toHaveLength(3);
    expect(groups[0].finding.dy).toBe(11);
  });

  it("keeps another edge, another element or another kind apart", () => {
    const found = [at("1x1", cut(9)), at("2x1", cut(9, ["right"])), at("3x1", { ...cut(9), selector: "div > p:nth-child(1)" }), at("4x1", { ...cut(9), kind: "exceeds" })];
    expect(groupFindings(found)).toHaveLength(4);
  });

  it("keeps two widgets' findings with the same path and edge apart", () => {
    const groups = groupFindings([at("2x1", cut(9), "Clock"), at("2x1", cut(9), "NowPlaying")]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.finding.widget)).toEqual(["Clock", "NowPlaying"]);
  });

  it("groups by the part where the element is named, whatever its path at each size", () => {
    const named = (sel: string) => ({ ...cut(9), selector: sel, part: "list.row" });
    expect(groupFindings([at("1x1", named("div:nth-child(1) > p:nth-child(2)")), at("2x1", named("div:nth-child(2) > p:nth-child(1)"))])).toHaveLength(1);
    expect(groupFindings([at("1x1", { ...named("a"), part: "list.row" }), at("2x1", { ...named("a"), part: "list.value" })])).toHaveLength(2);
  });

  it("groups an unnamed element by its path, without its part names", () => {
    const bare = (sel: string): Issue => ({ ...cut(9), selector: sel, part: "list > p", unnamed: true });
    expect(groupFindings([at("1x1", bare("div.a:nth-child(1)")), at("2x1", bare("div.a[list]:nth-child(1)"))])).toHaveLength(1);
    expect(groupFindings([at("1x1", bare("div.a:nth-child(1)")), at("2x1", bare("div.a:nth-child(2)"))])).toHaveLength(2);
  });

  it("does not merge notes, and keeps first-seen order", () => {
    const notes: Finding[] = noteFindings({ A: { "1x1": "one", "2x1": "two" } }, []);
    const groups = groupFindings([...notes, at("1x1", cut(9))]);
    expect(groups.map((g) => g.members.length)).toEqual([1, 1, 1]);
    expect(groups[0].finding.kind).toBe("note");
  });
});

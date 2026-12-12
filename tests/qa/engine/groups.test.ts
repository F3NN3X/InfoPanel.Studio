import { describe, expect, it } from "vitest";
import { groupFindings } from "@/qa/engine/groups";
import { issueFindings, noteFindings, type Finding } from "@/qa/engine/findings";
import type { Issue } from "@/qa/engine/probe";

const at = (span: string, i: Issue) => issueFindings({ key: `CodingAgents@${span}`, widget: "CodingAgents" }, [i])[0];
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

  it("does not merge notes, and keeps first-seen order", () => {
    const notes: Finding[] = noteFindings({ A: { "1x1": "one", "2x1": "two" } }, []);
    const groups = groupFindings([...notes, at("1x1", cut(9))]);
    expect(groups.map((g) => g.members.length)).toEqual([1, 1, 1]);
    expect(groups[0].finding.kind).toBe("note");
  });
});

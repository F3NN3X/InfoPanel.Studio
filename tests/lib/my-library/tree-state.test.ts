import { describe, expect, it } from "vitest";
import { FIRST_NODE, GROUPS_KEY, NODE_KEY, readClosed, readNode, writeClosed, writeNode } from "@/lib/my-library/tree-state";

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

const blocked = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("the Library tree's memory", () => {
  it("opens on All yours until a node is remembered", () => {
    expect(FIRST_NODE).toBe("yours");
    expect(readNode(store())).toBe("yours");
    const s = store();
    writeNode("backups", s);
    expect(readNode(s)).toBe("backups");
  });

  it("ignores a node that no longer exists, and storage that throws", () => {
    expect(readNode(store({ [NODE_KEY]: "media" }))).toBe("yours");
    expect(readNode(blocked)).toBe("yours");
    expect(() => writeNode("recent", blocked)).not.toThrow();
  });

  it("remembers the folded groups, in tree order, and drops what it does not know", () => {
    const s = store();
    writeClosed(["Built-in", "Smart"], s);
    expect(readClosed(s)).toEqual(["Smart", "Built-in"]);
    expect(readClosed(store({ [GROUPS_KEY]: '["Nope","Yours"]' }))).toEqual(["Yours"]);
    expect(readClosed(store({ [GROUPS_KEY]: "{oops" }))).toEqual([]);
    expect(readClosed(blocked)).toEqual([]);
    expect(() => writeClosed(["Yours"], blocked)).not.toThrow();
  });
});

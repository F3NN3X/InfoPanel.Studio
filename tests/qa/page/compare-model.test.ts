import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL, parsePanel, parseQaUrl, type Finding } from "@/qa/engine";
import { colourHex, compareQuery, compareText, columnState, diffRows, embedHref, lookOf, lookValue, parseCompare, settingChoices, startColumns, statusOf, summaryOf, type Measured } from "@/qa/page/compare-model";
import { hrefOf } from "@/qa/page/url-state";

// Compare's model: its address, a column's embedded page, the table of what differs and what the summary and the agent say of it.

const found = (over: Partial<Finding>): Finding => ({ id: "a", kind: "truncated", severity: "error", widget: "CpuMonitor", frameKey: "CpuMonitor@4x2", title: "14 px cut off at the right", ...over });
const part = (size: string, extra: Partial<Measured[string]> = {}): Measured[string] => ({ size, font: "14px Geist", weight: "400", colour: "#ffffff", rect: [0, 0, 10, 10], ...extra });

describe("Compare's address", () => {
  it("round-trips the axis, the columns (a comma or a percent in a value kept) and the setting", () => {
    const state = { axis: "setting" as const, cols: ["a,b", "100%", "plain"], key: "unit" };
    expect(parseCompare(`?qa${compareQuery(state)}`)).toEqual(state);
    expect(compareQuery({ axis: "look", cols: [], key: "" })).toBe("");
    expect(parseCompare("?qa&cmp=nope&cols=")).toEqual({ axis: "look", cols: [], key: "" });
  });

  it("reads at most four columns, and writes a Look's variant after a slash", () => {
    expect(parseCompare("?qa&cols=a,b,c,d,e").cols).toEqual(["a", "b", "c", "d"]);
    expect(compareQuery({ axis: "look", cols: ["classic", "deck/dusk"], key: "" })).toBe("&cols=classic,deck/dusk");
    expect(lookOf(lookValue("deck", "dusk"))).toEqual({ look: "deck", variant: "dusk" });
    expect(lookOf(lookValue("", ""))).toEqual({ look: "", variant: "" });
  });

  it("keeps Compare's state on its own screen only", () => {
    const loc = { pathname: "/", hash: "", search: "?qa&view=compare&cmp=data&cols=fixtures,stress" };
    const at = parseQaUrl("?qa&w=Clock");
    expect(hrefOf(at, loc)).toBe("/?qa&w=Clock&view=compare&cmp=data&cols=fixtures,stress");
    expect(hrefOf(at, loc, "runs")).toBe("/?qa&w=Clock&view=runs");
  });
});

describe("a column's embedded page", () => {
  const base = { panel: DEFAULT_PANEL, look: "", variant: "", data: "fixtures" as const, settings: {} };
  it("sets the one axis' value over the page's own", () => {
    expect(columnState(base, "look", "deck/dusk", "", undefined, parsePanel)).toMatchObject({ look: "deck", variant: "dusk" });
    expect(columnState(base, "data", "stress", "", undefined, parsePanel).data).toBe("stress");
    expect(columnState({ ...base, settings: { a: 1 } }, "setting", "true", "on", { type: "boolean" }, parsePanel).settings).toEqual({ a: 1, on: true });
  });

  it("is `?qa&embed=1` at one span, with the Look, data and settings of the column", () => {
    const href = embedHref("/", { widget: "CpuMonitor", span: [4, 2], sel: "CpuMonitor@4x2", ...base, look: "deck", settings: { unit: "F" } });
    expect(href).toContain("?qa&w=CpuMonitor&");
    expect(href).toContain("&look=deck&");
    expect(href).toContain("&spans=4x2&sel=CpuMonitor%404x2&embed=1&settings=");
    const q = parseQaUrl(href.slice(1));
    expect(q).toMatchObject({ w: "CpuMonitor", look: "deck", spans: [[4, 2]] });
    expect(JSON.parse(new URLSearchParams(href.split("?")[1]).get("settings")!)).toEqual({ unit: "F" });
  });

  it("starts with the page's value and the ones after it", () => {
    expect(startColumns(["a", "b", "c", "d"], "c")).toEqual(["c", "a", "b"]);
    expect(startColumns(["a", "b"], "b", 2)).toEqual(["b", "a"]);
    expect(settingChoices({ key: "k", label: "K", type: "boolean", default: false }, "false")).toEqual(["false", "true"]);
  });
});

describe("what differs", () => {
  const classic: Measured = { name: part("186×18"), value: part("40×20", { font: "20px Geist", colour: "#3b82f6" }) };
  const deck: Measured = { name: part("104×18"), value: part("40×20", { font: "20px Geist", colour: "#3b82f6" }) };

  it("lists a measure per part, differing where the columns' values are not all one", () => {
    const rows = diffRows([classic, deck], [[], [found({ part: "header.name" })]]);
    expect(rows).toHaveLength(8);
    const differing = rows.filter((r) => r.differs);
    expect(differing.map((r) => r.label)).toEqual(["name size"]);
    expect(differing[0].values).toEqual(["186×18", "104×18"]);
    // the value behind a finding in its column
    expect(differing[0].behind).toEqual([undefined, "error"]);
  });

  it("reads a part one column lacks as a difference", () => {
    const rows = diffRows([classic, { name: part("186×18") }], [[], []]);
    expect(rows.filter((r) => r.differs).map((r) => r.label)).toContain("value size");
  });

  it("has no differing row when the columns measure the same", () => {
    expect(diffRows([classic, { ...classic }], [[], []]).some((r) => r.differs)).toBe(false);
  });

  it("writes a computed colour as hex", () => {
    expect(colourHex("rgb(59, 130, 246)")).toBe("#3b82f6");
    expect(colourHex("rgba(0, 0, 0, 0.5)")).toBe("#000000 / 50%");
  });
});

describe("the summary", () => {
  const cols = (...f: Finding[][]) => f.map((findings, i) => ({ label: ["Classic", "Deck", "Nord", "Ember"][i], findings }));
  const cut = (part: string) => found({ part, kind: "truncated" });
  const theme = found({ id: "t", kind: "flag", severity: "warn", part: "num", title: "Font not the Look's" });

  it("counts the columns per kind and names the clean ones", () => {
    const s = summaryOf("look", cols([], [cut("name")], [theme], [cut("name")]), []);
    expect(s.title).toBe("Across 4 Looks");
    expect(s.line).toBe("Cut text in 2, Theme flag in 1");
    expect(s.clean).toEqual(["Classic"]);
    expect(statusOf([cut("name"), theme])).toEqual({ status: "error", word: "1 issue" });
    expect(statusOf([theme]).word).toBe("1 flag");
    expect(statusOf([found({ kind: "note", status: "open" })]).status).toBe("ok");
  });

  it("names one cause only when every column with findings has the same kind on the same part", () => {
    const rows = diffRows([{ name: part("186×18") }, { name: part("104×18") }, { name: part("84×18") }], [[], [], []]);
    const one = summaryOf("look", cols([], [cut("header.name")], [cut("name")]), rows);
    expect(one.cause?.text).toBe("Cut text on name in Deck and Nord; Classic is clean.");
    expect(one.cause?.evidence).toBe("name size: Classic 186×18 · Deck 104×18 · Nord 84×18");
    expect(summaryOf("look", cols([], [cut("name")], [theme]), rows).cause).toBeUndefined();
    expect(summaryOf("look", cols([], [cut("name")], []), rows).cause).toBeUndefined();
  });

  it("gives the agent the context, each column's findings and the differences table when it is attached", () => {
    const rows = diffRows([classic0(), { name: part("104×18") }], [[], [cut("name")]]);
    const base = { axis: "look" as const, widget: "CPU monitor", frame: "4×2", panel: "1920x1080/12x6", look: "", data: "fixtures", columns: [{ label: "Classic", findings: [] }, { label: "Deck", findings: [cut("name")] }], rows, href: "http://x/?qa", table: true };
    const text = compareText(base);
    expect(text).toContain("Widget QA · Compare · Look");
    expect(text).toContain("1 issue · 0 flags");
    expect(text).toContain("- Classic: clean");
    expect(text).toContain("| name size | 186×18 | 104×18 (issue) |");
    expect(compareText({ ...base, table: false })).not.toContain("What differs");
  });
});

const classic0 = (): Measured => ({ name: part("186×18") });

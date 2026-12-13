import { defaultOf, type ModuleSetting, type ModuleSettings } from "@/modules/types";
import { formatQaUrl, DEFAULT_QA_URL, type Finding, type Panel, type QaData, type Severity } from "@/qa/engine";
import type { PartRead } from "@/qa/capture/proof";
import { KIND_NAME } from "./Findings";

/**
 * Compare's model: its state in the address (`cmp=`, `cols=`, `ck=`), the address of a column's embedded page, what a column's page
 * measured and the table of what differs between columns, and the texts the summary and the agent get. Pure but for `embedHref`'s base.
 */

export const COMPARE_AXES = ["look", "panel", "setting", "data"] as const;
export type CompareAxis = (typeof COMPARE_AXES)[number];
export const AXIS_NAME: Readonly<Record<CompareAxis, string>> = { look: "Look", panel: "Panel", setting: "Setting", data: "Data" };
/** What the columns are, plural, for "Across 4 Looks". */
const AXIS_PLURAL: Readonly<Record<CompareAxis, string>> = { look: "Looks", panel: "Panels", setting: "values", data: "data modes" };

export const MIN_COLS = 2;
export const MAX_COLS = 4;

/** What the address says of the screen: the axis, the column values and, on the Setting axis, the setting compared. */
export interface CompareState {
  axis: CompareAxis;
  cols: string[];
  /** The setting's key (axis `setting`). */
  key: string;
}

export const DEFAULT_COMPARE: CompareState = { axis: "look", cols: [], key: "" };

// a comma or a percent in a value is written out, so the list splits on commas alone
const escape = (v: string) => v.replace(/%/g, "%25").replace(/,/g, "%2C");
const unescape = (v: string) => v.replace(/%(25|2C)/gi, (_, h: string) => (h === "25" ? "%" : ","));

/** The state a query string names: an unknown axis is Look, and at most `MAX_COLS` columns are read. */
export function parseCompare(search: string): CompareState {
  const q = new URLSearchParams(search);
  const axis = COMPARE_AXES.find((a) => a === q.get("cmp")) ?? DEFAULT_COMPARE.axis;
  const cols = (q.get("cols") ?? "").split(",").filter(Boolean).map(unescape).slice(0, MAX_COLS);
  return { axis, cols, key: axis === "setting" ? (q.get("ck") ?? "") : "" };
}

/** `&cmp=…&cols=…&ck=…` for what is not the default; none for the default. */
export function compareQuery(c: CompareState): string {
  return [
    c.axis !== DEFAULT_COMPARE.axis ? `&cmp=${c.axis}` : "",
    c.axis === "setting" && c.key ? `&ck=${encodeURIComponent(c.key)}` : "",
    c.cols.length ? `&cols=${c.cols.map((v) => encodeURIComponent(escape(v)).replace(/%2F/gi, "/")).join(",")}` : "",
  ].join("");
}

/** A Look and its variant as one column value: `deck`, `deck/dusk`; no Look is `none`. */
export const lookValue = (look: string, variant: string): string => (look ? (variant ? `${look}/${variant}` : look) : "none");
export const lookOf = (value: string): { look: string; variant: string } => {
  if (value === "none") return { look: "", variant: "" };
  const [look, variant = ""] = value.split("/");
  return { look, variant };
};

/** What a column is drawn with: the page's own, then the one axis the column sets. */
export interface ColumnBase {
  panel: Panel;
  look: string;
  variant: string;
  data: QaData;
  /** The page's `settings=` and `surface=`, under the column's setting. */
  settings: ModuleSettings;
}

/** A setting's value as a column holds it (text), and as the widget takes it. */
export const settingText = (v: unknown): string => String(v ?? "");
export function settingValue(def: Pick<ModuleSetting, "type"> | undefined, text: string): string | number | boolean {
  if (def?.type === "boolean") return text === "true";
  if (def?.type === "number") return Number.isFinite(Number(text)) && text !== "" ? Number(text) : 0;
  return text;
}

/** The column's own state: the base with the axis' value set. */
export function columnState(base: ColumnBase, axis: CompareAxis, value: string, key: string, def: Pick<ModuleSetting, "type"> | undefined, parsePanel: (text: string) => Panel | undefined): ColumnBase {
  if (axis === "look") return { ...base, ...lookOf(value) };
  if (axis === "panel") return { ...base, panel: parsePanel(value) ?? base.panel };
  if (axis === "data") return { ...base, data: value === "stress" || value === "live" ? value : "fixtures" };
  return key ? { ...base, settings: { ...base.settings, [key]: settingValue(def, value) } } : base;
}

/** The address of a column's embedded page: the widget at one span on one Panel, in its own Look, data and settings. */
export function embedHref(pathname: string, o: { widget: string; span: readonly [number, number]; sel: string } & ColumnBase): string {
  const q = formatQaUrl({ ...DEFAULT_QA_URL, w: o.widget, panel: o.panel, look: o.look, variant: o.variant, data: o.data, spans: [[o.span[0], o.span[1]]], sel: o.sel });
  const settings = Object.keys(o.settings).length ? `&settings=${encodeURIComponent(JSON.stringify(o.settings))}` : "";
  return `${pathname}${q}&embed=1${settings}`;
}

/** The columns a screen starts with on an axis: the page's own value, then the values after it in `options` (2 more, or 1 where the axis is short). */
export function startColumns(options: readonly string[], current: string, count = 3): string[] {
  const rest = options.filter((o) => o !== current);
  return [current, ...rest].slice(0, count);
}

/** What one column's page measured of a named part. */
export interface PartMeasure {
  /** `186×18`. */
  size: string;
  /** `14px Geist`. */
  font: string;
  weight: string;
  /** `#rrggbb`. */
  colour: string;
  /** Its box in px from the frame's top left. */
  rect: [number, number, number, number];
}
export type Measured = Record<string, PartMeasure>;

const hex = (n: number) => n.toString(16).padStart(2, "0");
/** A computed `rgb(…)` or `rgba(…)` colour as hex (the alpha as `/ 50%` where it is not opaque). */
export function colourHex(css: string): string {
  const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+%?))?\s*\)/.exec(css);
  if (!m) return css;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
  return `#${hex(Number(m[1]))}${hex(Number(m[2]))}${hex(Number(m[3]))}${alpha < 1 ? ` / ${Math.round(alpha * 100)}%` : ""}`;
}

/** The measures of a frame's parts (`readParts`): the size in whole px, the font and its weight, the colour. */
export function measuredOf(parts: readonly PartRead[]): Measured {
  return Object.fromEntries(
    parts.map((p) => {
      const [size, weight, ...family] = p.state.font.split(" ");
      const [w, h] = p.state.box.split(" at ")[0].split("x").map((n) => Math.round(Number(n)));
      return [p.name, { size: `${w}×${h}`, font: `${size} ${family.join(" ")}`, weight, colour: colourHex(p.state.colour), rect: p.rect }];
    })
  );
}

export const ASPECTS = ["size", "font", "weight", "colour"] as const;
export type Aspect = (typeof ASPECTS)[number];
const ASPECT_NAME: Readonly<Record<Aspect, string>> = { size: "size", font: "font", weight: "weight", colour: "colour" };

/** A row of What differs: one measure of one part, its value in each column (`undefined`: the part is not in that column). */
export interface DiffRow {
  part: string;
  aspect: Aspect;
  label: string;
  values: (string | undefined)[];
  differs: boolean;
  /** Per column, the worst severity of a finding on this part in it. */
  behind: (Severity | undefined)[];
}

/** A part's name without its number, and the last name of a finding's part (`header.value` is `value`). */
const baseName = (part: string) => part.replace(/#\d+$/, "");
const lastName = (part: string) => part.split(/[.\s>]+/).filter(Boolean).pop() ?? part;

/** Per part, the worst severity of the findings on it. */
export function behindParts(findings: readonly Finding[]): Map<string, Severity> {
  const out = new Map<string, Severity>();
  for (const f of findings) {
    if (!f.part || f.unnamed || f.accepted || f.status === "fixed" || f.kind === "note") continue;
    const name = lastName(f.part);
    const was = out.get(name);
    if (was !== "error" && !(was === "warn" && f.severity !== "error")) out.set(name, f.severity);
  }
  return out;
}

/** The rows of every part in any column and every measure: where the columns differ, and which values are behind a finding. */
export function diffRows(cols: readonly (Measured | undefined)[], findings: readonly (readonly Finding[])[]): DiffRow[] {
  const parts = [...new Set(cols.flatMap((c) => Object.keys(c ?? {})))];
  const behind = findings.map(behindParts);
  return parts.flatMap((part) =>
    ASPECTS.map((aspect): DiffRow => {
      const values = cols.map((c) => c?.[part]?.[aspect]);
      return { part, aspect, label: `${baseName(part)} ${ASPECT_NAME[aspect]}`, values, differs: new Set(values).size > 1, behind: behind.map((b) => b.get(baseName(part))) };
    })
  );
}

/** What a column found: open findings only (not a note, an accepted one or a fixed one). */
export const openFindings = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.kind !== "note" && !f.accepted && f.status !== "fixed");

/** A column's status line: clean, N issues or N flags (issues first). */
export function statusOf(findings: readonly Finding[]): { status: "ok" | "error" | "warn"; word: string } {
  const open = openFindings(findings);
  const errors = open.filter((f) => f.severity === "error").length;
  const flags = open.length - errors;
  if (errors) return { status: "error", word: `${errors} ${errors === 1 ? "issue" : "issues"}` };
  if (flags) return { status: "warn", word: `${flags} ${flags === 1 ? "flag" : "flags"}` };
  return { status: "ok", word: "clean" };
}

/** A column as the summary reads it. */
export interface SummaryColumn {
  label: string;
  findings: readonly Finding[];
}

export interface Summary {
  /** "Across 4 Looks". */
  title: string;
  /** "Cut text in 2, Theme flag in 1" or "No findings in any column". */
  line: string;
  /** Per kind: its name, tone and the columns it is in. */
  kinds: { id: string; name: string; status: "error" | "warn"; cols: string[] }[];
  clean: string[];
  /** One cause the findings share, when they do. */
  cause?: { text: string; evidence?: string };
}

/** The kind a finding is told as: a flag by its sub-kind's name, the rest by its kind's. */
const kindName = (f: Finding) => KIND_NAME[f.kind];

/**
 * What a compare says: per kind of finding the columns it is in, the clean ones, and ("Likely one cause") one cause when every column that
 * has findings has the same kind on the same part, in two or more columns, with the parts' measure that differs there.
 */
export function summaryOf(axis: CompareAxis, cols: readonly SummaryColumn[], rows: readonly DiffRow[]): Summary {
  const open = cols.map((c) => openFindings(c.findings));
  const kinds = new Map<string, Summary["kinds"][number]>();
  open.forEach((fs, i) => {
    for (const f of fs) {
      const id = `${f.kind}`;
      const k = kinds.get(id) ?? { id, name: kindName(f), status: f.severity === "error" ? "error" : "warn", cols: [] };
      if (f.severity === "error") k.status = "error";
      if (!k.cols.includes(cols[i].label)) k.cols.push(cols[i].label);
      kinds.set(id, k);
    }
  });
  const list = [...kinds.values()].sort((a, b) => (a.status === b.status ? b.cols.length - a.cols.length : a.status === "error" ? -1 : 1));
  const clean = cols.filter((_, i) => !open[i].length).map((c) => c.label);
  const line = list.length ? list.map((k) => `${k.name} in ${k.cols.length}`).join(", ") : "No findings in any column";
  return { title: `Across ${cols.length} ${AXIS_PLURAL[axis]}`, line, kinds: list, clean, cause: causeOf(cols, open, rows) };
}

function causeOf(cols: readonly SummaryColumn[], open: readonly (readonly Finding[])[], rows: readonly DiffRow[]): Summary["cause"] {
  const holding = open.map((fs, i) => ({ i, keys: new Set(fs.filter((f) => f.part && !f.unnamed).map((f) => `${f.kind}|${lastName(f.part!)}`)), all: fs })).filter((c) => c.all.length);
  if (holding.length < 2) return undefined;
  const [first, ...rest] = holding;
  const shared = [...first.keys].filter((k) => rest.every((c) => c.keys.has(k)));
  // one cause: every finding in every column is that one kind on that one part
  if (shared.length !== 1 || holding.some((c) => c.all.some((f) => !f.part || f.unnamed || `${f.kind}|${lastName(f.part)}` !== shared[0]))) return undefined;
  const [kind, part] = shared[0].split("|");
  const where = holding.map((c) => cols[c.i].label);
  const others = cols.filter((_, i) => !holding.some((c) => c.i === i)).map((c) => c.label);
  const row = rows.find((r) => baseName(r.part) === part && r.differs && r.aspect === "size") ?? rows.find((r) => baseName(r.part) === part && r.differs);
  const text = `${KIND_NAME[kind as Finding["kind"]]} on ${part} in ${joinNames(where)}${others.length ? `; ${joinNames(others)} ${others.length === 1 ? "is" : "are"} clean` : ""}.`;
  return { text, evidence: row ? `${row.label}: ${cols.map((c, i) => `${c.label} ${row.values[i] ?? "—"}`).join(" · ")}` : undefined };
}

const joinNames = (names: readonly string[]): string => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** What the agent gets from a compare: what was compared, each column's findings, and (`table`) the table of what differs. */
export interface CompareText {
  axis: CompareAxis;
  widget: string;
  frame: string;
  panel: string;
  look: string;
  data: string;
  columns: { label: string; findings: readonly Finding[] }[];
  rows: readonly DiffRow[];
  table: boolean;
  href: string;
}

export function compareText(c: CompareText): string {
  const open = c.columns.map((col) => openFindings(col.findings));
  const issues = open.flat().filter((f) => f.severity === "error").length;
  const flags = open.flat().length - issues;
  const lines = [
    `Widget QA · Compare · ${AXIS_NAME[c.axis]}`,
    `${c.widget} ${c.frame}, ${c.axis === "panel" ? "panels" : `panel ${c.panel}`}, ${c.axis === "look" ? "looks" : `look ${c.look || "none"}`}, ${c.axis === "data" ? "data modes" : c.data}`,
    `Columns: ${c.columns.map((col) => col.label).join(" · ")}`,
    `${issues} ${issues === 1 ? "issue" : "issues"} · ${flags} ${flags === 1 ? "flag" : "flags"}`,
    ...c.columns.flatMap((col, i) => (open[i].length ? open[i].map((f) => `- ${col.label}: ${KIND_NAME[f.kind]}${f.part ? ` ${f.part}` : ""} — ${f.title}`) : [`- ${col.label}: clean`])),
  ];
  if (c.table) {
    const differing = c.rows.filter((r) => r.differs);
    lines.push("", differing.length ? `What differs (${differing.length} of ${c.rows.length} measured):` : "What differs: nothing measured differs between the columns.");
    if (differing.length) {
      lines.push(`| Part | ${c.columns.map((col) => col.label).join(" | ")} |`, `| --- | ${c.columns.map(() => "---").join(" | ")} |`);
      for (const r of differing) lines.push(`| ${r.label} | ${r.values.map((v, i) => `${v ?? "—"}${r.behind[i] ? (r.behind[i] === "error" ? " (issue)" : " (flag)") : ""}`).join(" | ")} |`);
    }
  }
  lines.push(`Open: ${c.href}`);
  return lines.join("\n");
}

/** The default value of a setting as a column holds it. */
export const defaultText = (def: ModuleSetting): string => settingText(defaultOf(def, def.key));

/** Values to compare for a setting, the current first: a switch's both, a list's next options, a number's current and its double. */
export function settingChoices(def: ModuleSetting, current: string): string[] {
  if (def.type === "boolean") return current === "true" ? ["true", "false"] : ["false", "true"];
  if (def.type === "select") return startColumns((def.options ?? []).map((o) => String(o.value)), current);
  if (def.type === "number") {
    const n = Number(current) || 0;
    return [...new Set([String(n), String(Math.min(def.max ?? Infinity, n * 2 || 1)), String(Math.max(def.min ?? -Infinity, Math.round(n / 2)))])].slice(0, 3);
  }
  return [current, `${current} ${current}`].filter(Boolean);
}

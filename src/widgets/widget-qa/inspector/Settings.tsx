import { useEffect, useState } from "react";
import { Field, SelectField } from "@/components/ui/field";
import { categorize, tabOf } from "@/components/studio/inspector-categories";
import { STANDARD_KEYS } from "@/modules/standard-settings";
import type { DashboardModule, ModuleSetting, ModuleSettings, ModuleSettingValue } from "@/modules/types";
import type { SettingsPatch } from "../params";

const TABS = [
  ["show", "Show"],
  ["style", "Style"],
  ["data", "Data"],
  ["behaviour", "Behaviour"],
] as const;

/** A widget's own settings as the rows edit them (`ws=`): its values over the page's, and the patch a change writes. */
export interface OwnSettings {
  values: ModuleSettings;
  /** A key set to `undefined` goes back to the page's value. */
  onPatch: (patch: SettingsPatch) => void;
}

const BOX = "h-6 min-w-0 flex-1 px-1.5 text-micro";

/** A text-like row: edited in place and written on Enter or when it loses focus, so a half-typed value never redraws the frames. */
function TextValue({ s, value, onSet }: { s: ModuleSetting; value: ModuleSettingValue | undefined; onSet: (v: ModuleSettingValue | undefined) => void }) {
  const shown = value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    if (text === shown) return;
    if (!text) return onSet(undefined);
    onSet(s.type === "number" ? (Number.isFinite(Number(text)) ? Number(text) : text) : text);
  };
  return (
    <Field
      aria-label={s.label}
      mono
      type={s.type === "number" ? "number" : "text"}
      placeholder={s.default === undefined || s.default === "" ? s.type : String(s.default)}
      className={BOX}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

/** One setting: its key, an editor for its value (the widget's own, else its default) and a reset when the widget sets it. */
function SettingRow({ s, own }: { s: ModuleSetting; own?: OwnSettings }) {
  const opts = s.options?.map((o) => o.value).join(" | ");
  const set = own && Object.hasOwn(own.values, s.key);
  const value = set ? own.values[s.key] : s.default;
  // a preset writes its option's bundle with it, as the studio's inspector does
  const write = (v: ModuleSettingValue | undefined) => own?.onPatch({ [s.key]: v, ...(v !== undefined && s.type === "preset" ? s.options?.find((o) => o.value === v)?.applies : {}) });
  const editor = !own || s.type === "status" ? null : s.type === "boolean" ? (
    <input type="checkbox" aria-label={s.label} checked={value === true} onChange={(e) => write(e.target.checked)} />
  ) : (s.type === "select" || s.type === "preset") && s.options?.length ? (
    <SelectField aria-label={s.label} className={BOX} value={String(value ?? "")} options={s.options.map((o) => ({ value: o.value, label: o.label }))} onChange={(e) => write(e.target.value)} />
  ) : (
    <TextValue s={s} value={set ? value : undefined} onSet={write} />
  );
  return (
    <li title={`${s.label}${opts ? ` [${opts}]` : ""}`} className="font-ui-mono text-micro">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={set ? "shrink-0 text-ui-accent" : "shrink-0 text-ui-1"}>{s.key}</span>
        {editor ?? <span className="truncate text-ui-3">{`${s.type} = ${JSON.stringify(s.default)}`}</span>}
        {set && (
          <button type="button" aria-label={`Reset ${s.key}`} title="Back to the page's value" onClick={() => write(undefined)} className="shrink-0 rounded-ui-sm px-1 text-ui-3 hover:bg-ui-hover hover:text-ui-1">
            ×
          </button>
        )}
      </div>
      {!editor && opts && <span className="text-ui-3"> [{opts}]</span>}
    </li>
  );
}

interface Group {
  tab: string;
  label: string;
  sections: { id: string; title: string; general: boolean; defs: ModuleSetting[] }[];
}

/** The settings matching the search, of the widget's own rows or the general ones, per tab and section as the inspector files them. */
function groupsOf(mod: DashboardModule, own: boolean, needle: string): Group[] {
  const shown = (mod.settings ?? []).filter((d) => !d.hidden);
  const cats = categorize(shown);
  const match = (d: ModuleSetting) => !needle || d.key.toLowerCase().includes(needle) || d.label.toLowerCase().includes(needle);
  return TABS.flatMap(([tab, label]) => {
    const sections = cats.flatMap((c) => {
      const defs = c.defs.filter((d) => tabOf(d, c) === tab && STANDARD_KEYS.has(d.key) !== own && match(d));
      return defs.length ? [{ id: `${c.id}-${tab}`, title: c.title, general: c.general, defs }] : [];
    });
    return sections.length ? [{ tab, label, sections }] : [];
  });
}

function Groups({ groups, own }: { groups: Group[]; own?: OwnSettings }) {
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <div key={g.tab}>
          <p className="text-nano font-semibold uppercase tracking-wider text-ui-3">{g.label}</p>
          {g.sections.map((sec) => (
            <div key={sec.id} className="mt-1">
              <p className="text-micro text-ui-2">
                {sec.title}
                {sec.general && <span className="text-ui-3"> · general</span>}
              </p>
              <ul className="space-y-0.5 pl-2">
                {sec.defs.map((s) => (
                  <SettingRow key={s.key} s={s} own={own} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const count = (groups: Group[]) => groups.reduce((n, g) => n + g.sections.reduce((k, s) => k + s.defs.length, 0), 0);

/**
 * The widget's settings as its studio inspector files them (`categorize`, `tabOf`), searchable by key or label: its own rows first,
 * then the general ones (the same on every widget, `STANDARD_KEYS`), folded unless a search finds some. With `own`, each row edits the
 * widget's own value (`ws=`): this widget's frames redraw with it and no other widget's do.
 */
export function SettingsList({ mod, own }: { mod: DashboardModule; own?: OwnSettings }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const mine = groupsOf(mod, true, needle);
  const general = groupsOf(mod, false, needle);
  const setCount = own ? Object.keys(own.values).length : 0;
  return (
    <div className="space-y-2">
      <Field aria-label="Search settings" placeholder="Search settings" className="h-7 w-full px-2 text-caption" value={q} onChange={(e) => setQ(e.target.value)} />
      {own && (
        <p className="text-micro text-ui-3">
          {setCount ? `${setCount} set on this widget only (ws=). ` : "A change applies to this widget only (ws=). "}
          {setCount > 0 && (
            <button type="button" onClick={() => own.onPatch(Object.fromEntries(Object.keys(own.values).map((k) => [k, undefined])))} className="underline decoration-current/30 underline-offset-2 hover:text-ui-1">
              Reset all
            </button>
          )}
        </p>
      )}
      <p className="text-micro text-ui-3">{`Its own · ${count(mine)}`}</p>
      {mine.length ? <Groups groups={mine} own={own} /> : <p className="text-micro text-ui-3">{needle ? "None match." : "None: every setting is a general one."}</p>}
      <details open={(!!needle && general.length > 0) || general.some((g) => g.sections.some((sec) => sec.defs.some((d) => own && Object.hasOwn(own.values, d.key))))} key={needle ? "found" : "all"}>
        <summary className="cursor-pointer text-micro text-ui-3">{`General · ${count(general)}`}</summary>
        <div className="mt-1">
          <Groups groups={general} own={own} />
        </div>
      </details>
    </div>
  );
}

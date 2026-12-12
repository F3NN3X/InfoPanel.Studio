import { useCallback, useRef, useState } from "react";
import type { TweakChange, TweakProperty } from "@/qa/engine";
import { type Picked } from "./PickLayer";
import { stylesOf } from "./pick";

/** The text colours a Look sets as tokens (`--foreground` and the rest, HSL triplets), by the name the Tweak panel gives them. */
const TOKEN_NAMES: readonly { id: string; name: string }[] = [
  { id: "foreground", name: "Text" },
  { id: "muted-foreground", name: "Muted text" },
  { id: "primary", name: "Accent" },
  { id: "destructive", name: "Danger" },
];

/** The colour tokens the Look worn at `el` sets, read as `el` resolves them (a Look's pack or screen level may set them on a card, not the page). */
export const lookTokens = (el: Element): { id: string; name: string }[] => TOKEN_NAMES.filter((t) => getComputedStyle(el).getPropertyValue(`--${t.id}`).trim() !== "");

/** A token as a CSS colour. */
export const tokenColour = (id: string): string => `hsl(var(--${id}))`;

/** The token (its name) a computed colour is, among those the Look sets at `el`; else none. */
function tokenNameOf(color: string, el: HTMLElement): string | undefined {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  el.appendChild(probe);
  try {
    return lookTokens(el).find((t) => {
      probe.style.color = "";
      probe.style.color = tokenColour(t.id);
      return getComputedStyle(probe).color === color;
    })?.name;
  } finally {
    probe.remove();
  }
}

/** What a tweak changes on one element: the inline styles it put there, with what was there before, and each property's before and after. */
interface Entry {
  el: HTMLElement;
  box: HTMLElement;
  part: string;
  inline: Map<string, string>;
  changes: Map<TweakProperty, { from: string; to: string }>;
}

const px = (v: string) => `${Math.round(parseFloat(v) * 10) / 10} px`;

/** The property's value as the diff writes it, from the element's computed style. */
function readProperty(el: HTMLElement, property: TweakProperty): string {
  const s = stylesOf(el);
  if (property === "font-size") return px(s.fontSize);
  if (property === "font-weight") return s.fontWeight;
  if (property === "gap") return px(s.gap);
  if (property === "hidden") return getComputedStyle(el).display === "none" ? "hidden" : "shown";
  if (property === "color") return tokenNameOf(s.color, el) ?? s.color;
  const sides = s.padding.split(" ").map((v) => parseFloat(v));
  return `${sides.map((n) => Math.round(n * 10) / 10).join(" ")} px`;
}

/**
 * The Tweak panel's state (4.3): live changes to the picked elements as inline `!important` styles (`data-qa2-tweak` on each), only on the
 * frame they were made in, and the one-line diff they make. `clear` puts every element back (a note saved or discarded).
 */
export function useTweaks() {
  const entries = useRef(new Map<HTMLElement, Entry>());
  const [, bump] = useState(0);
  /** Entries whose element left the page (its frame redrew, the widget or the Look changed) are not changes any more. */
  const prune = () => {
    for (const el of entries.current.keys()) if (!el.isConnected) entries.current.delete(el);
  };
  const changes = (): TweakChange[] => (prune(), [...entries.current.values()]).flatMap((e) => [...e.changes].map(([property, c]) => ({ part: e.part, property, from: c.from, to: c.to })));

  const apply = useCallback(
    (p: Picked, property: TweakProperty, css: Record<string, string>, to: string) => {
      prune();
      let entry = entries.current.get(p.el);
      if (!entry) {
        entry = { el: p.el, box: p.box, part: p.el.getAttribute("data-part") ?? p.el.tagName.toLowerCase(), inline: new Map(), changes: new Map() };
        entries.current.set(p.el, entry);
      }
      const before = entry.changes.get(property)?.from ?? readProperty(p.el, property);
      for (const [k, v] of Object.entries(css)) {
        if (!entry.inline.has(k)) entry.inline.set(k, p.el.style.getPropertyValue(k));
        p.el.style.setProperty(k, v, "important");
      }
      p.el.setAttribute("data-qa2-tweak", "");
      // back to where it started: not a change any more
      if (before === to) revertEntry(entry, property, css);
      else entry.changes.set(property, { from: before, to });
      bump((n) => n + 1);
    },
    [],
  );
  const revertEntry = (entry: Entry, property: TweakProperty, css: Record<string, string>) => {
    for (const k of Object.keys(css)) {
      const was = entry.inline.get(k) ?? "";
      if (was) entry.el.style.setProperty(k, was);
      else entry.el.style.removeProperty(k);
      entry.inline.delete(k);
    }
    entry.changes.delete(property);
    if (!entry.changes.size) {
      entry.el.removeAttribute("data-qa2-tweak");
      entries.current.delete(entry.el);
    }
  };
  /** What a tweak set on `el` for `property` (the value as the diff writes it); none set: `undefined`. */
  const applied = (el: HTMLElement, property: TweakProperty) => entries.current.get(el)?.changes.get(property)?.to;
  /** Is a tweak applied on this frame's box? Its checks wait: they would read the what-if, not the widget. */
  const holds = (box: HTMLElement) => {
    prune();
    return [...entries.current.values()].some((e) => e.box === box);
  };
  /** Puts every element back, and returns the frames' boxes it was on (the checks they missed run again). */
  const clear = useCallback((): HTMLElement[] => {
    const boxes = [...new Set([...entries.current.values()].map((e) => e.box))];
    for (const e of entries.current.values()) {
      for (const [k, was] of e.inline) (was ? e.el.style.setProperty(k, was) : e.el.style.removeProperty(k));
      e.el.removeAttribute("data-qa2-tweak");
    }
    entries.current.clear();
    bump((n) => n + 1);
    return boxes;
  }, []);
  return { changes: changes(), apply, applied, clear, holds };
}

export type Tweaks = ReturnType<typeof useTweaks>;

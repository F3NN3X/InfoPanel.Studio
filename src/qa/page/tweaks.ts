import { useCallback, useRef, useState } from "react";
import type { TweakChange, TweakProperty } from "@/qa/engine";
import { type Picked } from "./PickLayer";
import { lookTokens, stylesOf, tokenOf } from "./pick";

/** The token (its name) a computed colour is, among those the Look sets at `el`; else none. */
const tokenNameOf = (color: string, el: HTMLElement): string | undefined => lookTokens(el).find((t) => t.id === tokenOf(color, el))?.name;

/** An inline style as it was before a tweak: its value and its priority (`important` or none). */
interface Inline {
  value: string;
  priority: string;
}

/** What a tweak changes on one element: the inline styles it put there, with what was there before, and each property's before and after. */
interface Entry {
  el: HTMLElement;
  box: HTMLElement;
  part: string;
  inline: Map<string, Inline>;
  changes: Map<TweakProperty, { from: string; to: string }>;
}

/** Puts an inline style back as it was, `!important` included. */
const restore = (el: HTMLElement, k: string, was: Inline | undefined) => (was?.value ? el.style.setProperty(k, was.value, was.priority) : el.style.removeProperty(k));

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
        if (!entry.inline.has(k)) entry.inline.set(k, { value: p.el.style.getPropertyValue(k), priority: p.el.style.getPropertyPriority(k) });
        p.el.style.setProperty(k, v, "important");
      }
      p.el.setAttribute("data-qa2-tweak", "");
      // back to where it started: not a change any more
      if (before === to) revertEntry(entry, property, Object.keys(css));
      else entry.changes.set(property, { from: before, to });
      bump((n) => n + 1);
    },
    [],
  );
  const revertEntry = (entry: Entry, property: TweakProperty, keys: string[]) => {
    for (const k of keys) {
      restore(entry.el, k, entry.inline.get(k));
      entry.inline.delete(k);
    }
    entry.changes.delete(property);
    if (!entry.changes.size) {
      entry.el.removeAttribute("data-qa2-tweak");
      entries.current.delete(entry.el);
    }
  };
  /** Takes `property`'s tweak off the picked element (the inline styles `keys` back as they were): the Look's own value again, no change in the diff. */
  const reset = useCallback((p: Picked, property: TweakProperty, keys: string[]) => {
    const entry = entries.current.get(p.el);
    if (!entry?.changes.has(property)) return;
    revertEntry(entry, property, keys);
    bump((n) => n + 1);
  }, []);
  /** What a tweak set on `el` for `property` (the value as the diff writes it); none set: `undefined`. */
  const applied = (el: HTMLElement, property: TweakProperty) => entries.current.get(el)?.changes.get(property)?.to;
  /** Is a tweak applied on this frame's box? Its checks wait: they would read the what-if, not the widget. */
  const holds = (box: HTMLElement) => {
    prune();
    return [...entries.current.values()].some((e) => e.box === box);
  };
  /** Is a tweak applied on the frame `key` is (a copy of it waits as its frame does: a zoomed Sizes checks an unscaled copy)? */
  const holdsFrame = (key: string) => {
    prune();
    return [...entries.current.values()].some((e) => e.box.getAttribute("data-qa2-box") === key);
  };
  /** Puts every element back, and returns the frames' boxes it was on (the checks they missed run again). */
  const clear = useCallback((): HTMLElement[] => {
    const boxes = [...new Set([...entries.current.values()].map((e) => e.box))];
    for (const e of entries.current.values()) {
      for (const [k, was] of e.inline) restore(e.el, k, was);
      e.el.removeAttribute("data-qa2-tweak");
    }
    entries.current.clear();
    bump((n) => n + 1);
    return boxes;
  }, []);
  return { changes: changes(), apply, reset, applied, clear, holds, holdsFrame };
}

export type Tweaks = ReturnType<typeof useTweaks>;
